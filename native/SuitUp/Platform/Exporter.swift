// Hands a finished PDF (or Batch's zip of them) to the system: share sheet, save panel or print dialog.
import SwiftUI
import UniformTypeIdentifiers
#if os(iOS)
import UIKit
#else
import AppKit
import PDFKit
#endif

@MainActor
enum Exporter {
    private static var folder: URL {
        FileManager.default.temporaryDirectory.appendingPathComponent("Export", isDirectory: true)
    }

    /// Writes the PDF to a temporary file under a safe name, for the share sheet.
    static func temporaryFile(_ data: Data, name: String) throws -> URL {
        removeStaleFiles()
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        let url = folder.appendingPathComponent(safeName(name))
        try data.write(to: url, options: .atomic)
        return url
    }

    /// Removes copies made for the share sheet more than an hour ago; nothing else ever does. Newer ones stay: a share
    /// (AirDrop, Mail) can still be reading its file after the sheet has closed.
    static func removeStaleFiles() {
        let manager = FileManager.default
        guard let files = try? manager.contentsOfDirectory(at: folder, includingPropertiesForKeys: [.contentModificationDateKey]) else { return }
        let cutoff = Date().addingTimeInterval(-3600)
        for file in files {
            let modified = (try? file.resourceValues(forKeys: [.contentModificationDateKey]))?.contentModificationDate ?? .distantPast
            if modified < cutoff { try? manager.removeItem(at: file) }
        }
    }

    static func safeName(_ name: String) -> String {
        let unsafe = CharacterSet(charactersIn: "/\\:?%*|\"<>").union(.newlines).union(.controlCharacters)
        let cleaned = name.components(separatedBy: unsafe).joined(separator: "-").trimmingCharacters(in: .whitespaces)
        let base = cleaned.isEmpty ? "Document" : cleaned
        let lower = base.lowercased()
        // Batch hands over its copies as one .zip; everything else is a PDF.
        return lower.hasSuffix(".pdf") || lower.hasSuffix(".zip") ? base : base + ".pdf"
    }

    #if os(iOS)
    static func share(_ data: Data, name: String) {
        guard let url = try? temporaryFile(data, name: name), let host = topController() else { return }
        let sheet = UIActivityViewController(activityItems: [url], applicationActivities: nil)
        if let popover = sheet.popoverPresentationController {
            popover.sourceView = host.view
            popover.sourceRect = anchor(in: host.view)
        }
        host.present(sheet, animated: true)
    }

    static func shareLink(_ url: URL, title _: String) {
        guard let host = topController() else { return }
        let sheet = UIActivityViewController(activityItems: [url], applicationActivities: nil)
        if let popover = sheet.popoverPresentationController {
            popover.sourceView = host.view
            popover.sourceRect = anchor(in: host.view)
        }
        host.present(sheet, animated: true)
    }

    static func printPDF(_ data: Data, title: String) {
        let controller = UIPrintInteractionController.shared
        let info = UIPrintInfo(dictionary: nil)
        info.jobName = title
        info.outputType = .general
        controller.printInfo = info
        controller.printingItem = data
        if UIDevice.current.userInterfaceIdiom == .pad, let host = topController() {
            controller.present(from: anchor(in: host.view), in: host.view, animated: true, completionHandler: nil)
        } else {
            controller.present(animated: true, completionHandler: nil)
        }
    }

    /// Takes down a share sheet or print dialog when the app locks. UIKit presents them above the window, so the lock
    /// screen and the privacy cover sit under them: the document could still be sent, and shows in the app switcher.
    static func dismissForLock() {
        UIPrintInteractionController.shared.dismiss(animated: false)
        let scenes = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
        for window in scenes.flatMap(\.windows) {
            var host = window.rootViewController
            while let next = host?.presentedViewController {
                if next is UIActivityViewController {
                    host?.dismiss(animated: false)
                    break
                }
                host = next
            }
        }
    }

    /// Top-right corner, where the share and print controls sit.
    private static func anchor(in view: UIView) -> CGRect {
        CGRect(x: view.bounds.maxX - 60, y: view.safeAreaInsets.top + 22, width: 1, height: 1)
    }

    private static func topController() -> UIViewController? {
        let scenes = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
        let window = scenes.flatMap(\.windows).first(where: \.isKeyWindow) ?? scenes.first?.windows.first
        var top = window?.rootViewController
        while let next = top?.presentedViewController { top = next }
        return top
    }
    #else
    static func save(_ data: Data, name: String) {
        let panel = NSSavePanel()
        panel.nameFieldStringValue = safeName(name)
        panel.allowedContentTypes = panel.nameFieldStringValue.lowercased().hasSuffix(".zip") ? [.zip] : [.pdf]
        panel.canCreateDirectories = true
        guard panel.runModal() == .OK, let url = panel.url else { return }
        do {
            try data.write(to: url, options: .atomic)
        } catch {
            NSAlert(error: error).runModal()
        }
    }

    static func share(_ data: Data, name: String) {
        guard let url = try? temporaryFile(data, name: name), let view = NSApp.keyWindow?.contentView else {
            return save(data, name: name)
        }
        let picker = NSSharingServicePicker(items: [url])
        picker.show(relativeTo: CGRect(x: view.bounds.maxX - 80, y: view.bounds.maxY - 4, width: 1, height: 1), of: view, preferredEdge: .minY)
    }

    static func shareLink(_ url: URL, title _: String) {
        guard let view = NSApp.keyWindow?.contentView else {
            NSPasteboard.general.clearContents()
            NSPasteboard.general.setString(url.absoluteString, forType: .string)
            return
        }
        let picker = NSSharingServicePicker(items: [url])
        picker.show(relativeTo: CGRect(x: view.bounds.maxX - 80, y: view.bounds.maxY - 4, width: 1, height: 1), of: view, preferredEdge: .minY)
    }

    static func printPDF(_ data: Data, title: String) {
        guard let document = PDFDocument(data: data),
              let operation = document.printOperation(for: NSPrintInfo.shared, scalingMode: .pageScaleToFit, autoRotate: true)
        else { return }
        operation.jobTitle = title
        if let window = NSApp.keyWindow ?? NSApp.mainWindow {
            operation.runModal(for: window, delegate: nil, didRun: nil, contextInfo: nil)
        } else {
            operation.run()
        }
    }
    #endif
}
