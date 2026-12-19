// Continuity Camera on the Mac: File › Import from iPhone or iPad (ImportFromDevicesCommands in SuitUpApp).
// "Scan Documents" arrives as a PDF and opens as is. Photos become one PDF through ScanComposer, the same
// code the iPhone document camera uses, and open like a picked file.
import SwiftUI
#if os(macOS)
import AppKit
import UniformTypeIdentifiers
#endif

extension View {
    /// Accepts PDFs and photos from Continuity Camera on the Mac. Does nothing on iPhone and iPad.
    func importsDeviceScans() -> some View {
        #if os(macOS)
        modifier(DeviceImport())
        #else
        self
        #endif
    }
}

#if os(macOS)
/// One item from the device, handed to a task. NSItemProvider is thread-safe and each item is loaded once.
private struct ImportedItem: @unchecked Sendable {
    let provider: NSItemProvider

    func holds(_ type: UTType) -> Bool {
        provider.hasItemConformingToTypeIdentifier(type.identifier)
    }

    /// The device's name for the file, ending in .pdf; a dated scan name when it gives none.
    var pdfName: String {
        let name = (provider.suggestedName ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        if name.isEmpty { return ScanComposer.fileName() }
        return name.lowercased().hasSuffix(".pdf") ? name : name + ".pdf"
    }

    func load(_ type: UTType) async throws -> Data {
        try await withCheckedThrowingContinuation { continuation in
            _ = provider.loadDataRepresentation(forTypeIdentifier: type.identifier) { data, error in
                if let data {
                    continuation.resume(returning: data)
                } else {
                    continuation.resume(throwing: error ?? CocoaError(.fileReadUnknown))
                }
            }
        }
    }
}

private struct DeviceImport: ViewModifier {
    @Environment(AppModel.self) private var model
    @State private var composing = false

    func body(content: Content) -> some View {
        content
            .importsItemProviders([.pdf, .image]) { providers in
                let items = providers.map { ImportedItem(provider: $0) }
                guard !items.isEmpty else { return false }
                receive(items)
                return true
            }
            .overlay {
                if composing { BusyView() }
            }
    }

    private func receive(_ items: [ImportedItem]) {
        // Read while the view is installed; the task below outlives this call.
        let model = self.model
        Task { @MainActor in
            // A scanned document: the first PDF, as it came.
            if let item = items.first(where: { $0.holds(.pdf) }) {
                do {
                    let data = try await item.load(.pdf)
                    model.open(name: item.pdfName, data: data)
                } catch {
                    model.show("Import failed.")
                }
                return
            }
            // Photos: one page each, in the order they came.
            composing = true
            defer { composing = false }
            do {
                var images: [Data] = []
                for item in items where item.holds(.image) {
                    images.append(try await item.load(.image))
                }
                let pages = images
                let pdf = try await Task.detached(priority: .userInitiated) {
                    try ScanComposer.pdf(imageData: pages)
                }.value
                try ScanComposer.open(pdf, model: model)
            } catch {
                model.show("Import failed.")
            }
        }
    }
}
#endif
