// Owns the one web view that runs the web app, and both directions of the "suitup" bridge.
import WebKit
import os
#if os(iOS)
import UIKit
#else
import AppKit
#endif

private let log = Logger(subsystem: "com.blakew316.suitup", category: "web")

@MainActor
final class WebController: NSObject, WKNavigationDelegate {
    let webView: WKWebView
    var onMessage: ((BridgeMessage) -> Void)?
    /// True between the page's "ready" message and the next reload.
    private(set) var isReady = false
    private var queued: [(name: String, args: [String], blob: Data?)] = []
    private var loadAttempts = 0
    /// The page load in flight; nil once it finished or was given up. Only this one may retry. Starting a load
    /// cancels the one before it, and that cancelled load must not schedule a reload of its own: 250 ms later it
    /// would reload a page already running, stopping its fetches mid-task.
    private var navigation: WKNavigation?

    override init() {
        let proxy = MessageProxy()
        let content = WKUserContentController()
        content.add(proxy, name: "suitup")
        // What this build of the app can do for the page: read scans with Apple's text recognition (TextReader.swift).
        content.addUserScript(WKUserScript(source: "window.suitupCaps = ['vision'];", injectionTime: .atDocumentStart, forMainFrameOnly: true))
        SelfTest.install(in: content)
        let config = WKWebViewConfiguration()
        config.userContentController = content
        config.websiteDataStore = SelfTest.isOn ? .nonPersistent() : .default()
        #if os(iOS)
        config.dataDetectorTypes = []
        #endif
        let web = WKWebView(frame: .zero, configuration: config)
        #if os(iOS)
        web.isOpaque = false
        web.backgroundColor = .clear
        web.scrollView.backgroundColor = .clear
        // The page lays itself out under the floating controls using env(safe-area-inset-*) and the insets the app sends.
        web.scrollView.contentInsetAdjustmentBehavior = .never
        web.scrollView.bounces = false
        #endif
        #if os(macOS)
        // Dropped PDFs go to the window's drop handler (RootView), not to the page.
        web.unregisterDraggedTypes()
        #endif
        #if DEBUG
        web.isInspectable = true
        #endif
        webView = web
        super.init()
        proxy.target = self
        web.navigationDelegate = self
        #if os(macOS)
        web.uiDelegate = self
        #endif
    }

    func load() {
        isReady = false
        navigation = webView.load(URLRequest(url: LocalServer.origin))
    }

    /// Reloads if the page never reached "ready" (server was down, or the content process was killed in the background).
    /// A load still in flight is left alone: it retries on its own.
    func reloadIfNeeded() {
        guard !isReady, navigation == nil else { return }
        loadAttempts = 0
        load()
    }

    /// Runs window.suitupNative[name](...args). Calls made before the page is ready wait in order.
    ///
    /// With `blob`, PDF bytes go along without crossing the bridge: LocalServer keeps them under a single-use
    /// token, valid for 60 s from when the call runs, and the token is passed as the last argument. The page
    /// fetches /blob/<token> (fetchBlob in src/native/bridge.ts).
    func call(_ name: String, _ args: [String] = [], blob: Data? = nil) {
        guard isReady else {
            queued.append((name, args, blob))
            return
        }
        var args = args
        if let blob {
            guard let token = BlobStore.shared.offer(blob) else {
                log.error("\(name, privacy: .public): no blob token")
                return
            }
            args.append(token)
        }
        webView.callAsyncJavaScript(
            "return await window.suitupNative?.[name]?.(...args) ?? null",
            arguments: ["name": name, "args": args],
            in: nil,
            in: .page
        ) { result in
            if case .failure(let error) = result {
                log.error("\(name, privacy: .public): \(error.localizedDescription, privacy: .public)")
            }
        }
    }

    fileprivate func receive(_ message: WKScriptMessage) {
        let origin = message.frameInfo.securityOrigin
        guard message.frameInfo.isMainFrame,
              origin.host == "127.0.0.1",
              origin.port == Int(LocalServer.port)
        else { return }
        if let body = message.body as? [String: Any], let upload = body["upload"] as? String {
            return expectUpload(body, id: upload)
        }
        guard let parsed = BridgeMessage(body: message.body) else { return }
        if case .ready = parsed {
            isReady = true
            loadAttempts = 0
            let pending = queued
            queued.removeAll()
            for item in pending { call(item.name, item.args, blob: item.blob) }
        }
        onMessage?(parsed)
    }

    /// A message whose PDF bytes follow through LocalServer (postBytes in src/native/bridge.ts). Answers
    /// blobToken(id, token) with a single-use upload token, and handles the message once the bytes are in. An
    /// empty token refuses.
    private func expectUpload(_ body: [String: Any], id: String) {
        guard Self.isUploadID(id),
              let type = body["type"] as? String,
              BridgeMessage.uploadTypes.contains(type),
              JSONSerialization.isValidJSONObject(body),
              let meta = try? JSONSerialization.data(withJSONObject: body)
        else { return call("blobToken", [id, ""]) }
        let token = BlobStore.shared.expect { bytes in
            Task { @MainActor in self.uploaded(meta, bytes) }
        }
        call("blobToken", [id, token ?? ""])
    }

    private func uploaded(_ meta: Data, _ bytes: Data) {
        guard let parsed = BridgeMessage(data: meta, blob: bytes) else { return }
        onMessage?(parsed)
    }

    /// 16 lowercase hex digits (requestId in src/native/bridge.ts).
    private static func isUploadID(_ id: String) -> Bool {
        id.utf8.count == 16 && id.utf8.allSatisfy { (48...57).contains($0) || (97...102).contains($0) }
    }

    // MARK: WKNavigationDelegate

    func webView(_ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction) async -> WKNavigationActionPolicy {
        guard let url = navigationAction.request.url else { return .cancel }
        if url.host == "127.0.0.1", url.port == Int(LocalServer.port) { return .allow }
        switch url.scheme {
        case "about", "blob", "data":
            return .allow
        case "http", "https", "mailto", "tel":
            #if os(iOS)
            UIApplication.shared.open(url, options: [:], completionHandler: nil)
            #else
            NSWorkspace.shared.open(url)
            #endif
            return .cancel
        default:
            return .cancel
        }
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: any Error) {
        // A load replaced by a newer one fails too (cancelled); the newer one carries on.
        guard let navigation, navigation === self.navigation else { return }
        // The server may not be listening yet (first launch, or just back from the background). Try again shortly.
        guard loadAttempts < 40 else {
            log.error("page did not load: \(error.localizedDescription, privacy: .public)")
            self.navigation = nil
            return
        }
        loadAttempts += 1
        Task { @MainActor [weak self, navigation] in
            try? await Task.sleep(for: .milliseconds(250))
            guard let self, self.navigation === navigation, !self.isReady else { return }
            self.load()
        }
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        guard let navigation, navigation === self.navigation else { return }
        self.navigation = nil
        loadAttempts = 0
    }

    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: any Error) {
        guard let navigation, navigation === self.navigation else { return }
        log.error("page load failed after it began: \(error.localizedDescription, privacy: .public)")
        self.navigation = nil
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        log.error("web content process ended; reloading")
        load()
    }
}

/// Holds the controller weakly: WKUserContentController retains its handlers, which would otherwise leak the controller.
@MainActor
private final class MessageProxy: NSObject, WKScriptMessageHandler {
    weak var target: WebController?

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        target?.receive(message)
    }
}

#if os(macOS)
// A file input on the page (Batch's CSV step, after a CSV that didn't read) does nothing in a Mac web view unless the
// app shows the open panel itself. iPhone and iPad web views show the document picker on their own.
extension WebController: WKUIDelegate {
    func webView(_ webView: WKWebView, runOpenPanelWith parameters: WKOpenPanelParameters, initiatedByFrame frame: WKFrameInfo) async -> [URL]? {
        let panel = NSOpenPanel()
        panel.allowsMultipleSelection = parameters.allowsMultipleSelection
        panel.canChooseDirectories = false
        panel.canChooseFiles = true
        return await panel.begin() == .OK ? panel.urls : nil
    }
}
#endif
