// Puts the shared web view (the document canvas) into the SwiftUI hierarchy.
// The same WKWebView instance is returned every time, so the page and its state survive layout changes.
import SwiftUI
import WebKit

#if os(iOS)
struct CanvasView: UIViewRepresentable {
    let webView: WKWebView

    func makeUIView(context: Context) -> WKWebView { webView }
    func updateUIView(_ uiView: WKWebView, context: Context) {}
}
#else
struct CanvasView: NSViewRepresentable {
    let webView: WKWebView

    func makeNSView(context: Context) -> WKWebView { webView }
    func updateNSView(_ nsView: WKWebView, context: Context) {}
}
#endif
