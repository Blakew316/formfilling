// Scan on iPhone and iPad: the VisionKit document camera finds, straightens and crops each page. The pages
// become one PDF (ScanComposer) that opens through the same path as a picked file, so the scan reader and
// Auto-fill run on it. The Mac has no document camera; it takes scans from an iPhone (DeviceImport.swift).
import SwiftUI
#if os(iOS)
import UIKit
import VisionKit
#endif

enum DocumentScanner {
    /// The document camera can run here: iPhone or iPad with a camera. Never on the Mac.
    @MainActor static var isAvailable: Bool {
        #if os(iOS)
        VNDocumentCameraViewController.isSupported
        #else
        false
        #endif
    }
}

extension View {
    /// Presents the document camera while `isPresented` is true. Does nothing on the Mac.
    func documentScanner(isPresented: Binding<Bool>) -> some View {
        #if os(iOS)
        modifier(DocumentScanSheet(isPresented: isPresented))
        #else
        self
        #endif
    }
}

#if os(iOS)
/// Camera pages, handed to a background task. UIImage is immutable and safe to read from any thread.
private struct ScannedPages: @unchecked Sendable {
    let images: [UIImage]
}

private struct DocumentScanSheet: ViewModifier {
    @Binding var isPresented: Bool
    @Environment(AppModel.self) private var model
    @State private var composing = false

    func body(content: Content) -> some View {
        content
            .fullScreenCover(isPresented: $isPresented) {
                DocumentCamera { outcome in
                    isPresented = false
                    finish(outcome)
                }
                .ignoresSafeArea()
                .lockCover()
            }
            .overlay {
                if composing { BusyView() }
            }
    }

    private func finish(_ outcome: DocumentCamera.Outcome) {
        // Read while the view is installed; the task below outlives this call.
        let model = self.model
        switch outcome {
        case .cancelled:
            return
        case .failed:
            model.show("Scan failed.")
        case .scanned(let pages):
            composing = true
            Task { @MainActor in
                defer { composing = false }
                do {
                    let pdf = try await Task.detached(priority: .userInitiated) {
                        try ScanComposer.pdf(images: pages.images)
                    }.value
                    try ScanComposer.open(pdf, model: model)
                } catch {
                    model.show("Scan failed.")
                }
            }
        }
    }
}

/// VNDocumentCameraViewController in SwiftUI. Reports once: scanned pages, cancel or failure.
private struct DocumentCamera: UIViewControllerRepresentable {
    enum Outcome {
        case scanned(ScannedPages)
        case cancelled
        case failed
    }

    var onOutcome: (Outcome) -> Void

    func makeCoordinator() -> Coordinator {
        Coordinator(onOutcome: onOutcome)
    }

    func makeUIViewController(context: Context) -> VNDocumentCameraViewController {
        let camera = VNDocumentCameraViewController()
        camera.delegate = context.coordinator
        return camera
    }

    func updateUIViewController(_ camera: VNDocumentCameraViewController, context: Context) {
        context.coordinator.onOutcome = onOutcome
    }

    @MainActor
    final class Coordinator: NSObject {
        var onOutcome: (Outcome) -> Void
        private var reported = false

        init(onOutcome: @escaping (Outcome) -> Void) {
            self.onOutcome = onOutcome
        }

        func report(_ outcome: Outcome) {
            guard !reported else { return }
            reported = true
            onOutcome(outcome)
        }
    }
}

extension DocumentCamera.Coordinator: @preconcurrency VNDocumentCameraViewControllerDelegate {
    func documentCameraViewController(_ controller: VNDocumentCameraViewController, didFinishWith scan: VNDocumentCameraScan) {
        var images: [UIImage] = []
        for index in 0..<scan.pageCount {
            images.append(scan.imageOfPage(at: index))
        }
        report(images.isEmpty ? .cancelled : .scanned(ScannedPages(images: images)))
    }

    func documentCameraViewControllerDidCancel(_ controller: VNDocumentCameraViewController) {
        report(.cancelled)
    }

    func documentCameraViewController(_ controller: VNDocumentCameraViewController, didFailWithError error: any Error) {
        report(.failed)
    }
}
#endif
