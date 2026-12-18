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
    private var queued: [(name: String, args: [String])] = []
    private var loadAttempts = 0

    override init() {
        let proxy = MessageProxy()
        let content = WKUserContentController()
        content.add(proxy, name: "suitup")
        let config = WKWebViewConfiguration()
        config.userContentController = content
        config.websiteDataStore = .default()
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
    }

    func load() {
        isReady = false
        webView.load(URLRequest(url: LocalServer.origin))
    }

    /// Reloads if the page never reached "ready" (server was down, or the content process was killed in the background).
    func reloadIfNeeded() {
        guard !isReady else { return }
        loadAttempts = 0
        load()
    }

    /// Runs window.suitupNative[name](...args). Calls made before the page is ready wait in order.
    func call(_ name: String, _ args: [String] = []) {
        guard isReady else {
            queued.append((name, args))
            return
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
              origin.port == Int(LocalServer.port),
              let parsed = BridgeMessage(body: message.body)
        else { return }
        if case .ready = parsed {
            isReady = true
            loadAttempts = 0
            let pending = queued
            queued.removeAll()
            for item in pending { call(item.name, item.args) }
        }
        onMessage?(parsed)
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
        // The server may not be listening yet (first launch, or just back from the background). Try again shortly.
        guard loadAttempts < 40 else {
            log.error("page did not load: \(error.localizedDescription, privacy: .public)")
            return
        }
        loadAttempts += 1
        Task { @MainActor [weak self] in
            try? await Task.sleep(for: .milliseconds(250))
            self?.load()
        }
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
