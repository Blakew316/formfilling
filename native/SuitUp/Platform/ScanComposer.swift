// Turns page images into one PDF: the iPhone / iPad document camera (DocumentScanner.swift) and photos from
// Continuity Camera on the Mac (DeviceImport.swift). Each page is scaled to at most 2600 px on its long edge,
// JPEG-compressed at 0.8 and placed on a page that fits US Letter, so the scan reader renders it at about the
// resolution it reads best while the file stays small. Core Graphics writes the PDF directly: that fixes each
// page's size and embeds the JPEG bytes as they are.
import CoreGraphics
import Foundation
import ImageIO
import UniformTypeIdentifiers
#if os(iOS)
import UIKit
#endif

enum ScanComposer {
    enum Failure: Error {
        case noPages
        case unreadableImage
        case cannotWrite
    }

    /// Longest edge of a page image, in pixels.
    static let maxPixels = 2600
    /// JPEG quality, 0...1.
    static let quality = 0.8
    /// US Letter in points. Pages fit inside it (turned for landscape scans) and keep the image's shape.
    private static let letter = CGSize(width: 612, height: 792)

    /// Image files (JPEG, HEIC, PNG…), one page each, in order. EXIF orientation is applied.
    static func pdf(imageData: [Data]) throws -> Data {
        try pdf(pageCount: imageData.count) { ScanComposer.decode(imageData[$0]) }
    }

    /// Builds the PDF one page at a time, so only one full-size image is in memory at once.
    /// `page` returns the upright image for an index, or nil if it cannot be read.
    static func pdf(pageCount: Int, page: (Int) -> CGImage?) throws -> Data {
        guard pageCount > 0 else { throw Failure.noPages }
        let output = NSMutableData()
        var defaultBox = CGRect(origin: .zero, size: letter)
        guard let consumer = CGDataConsumer(data: output as CFMutableData),
              let context = CGContext(consumer: consumer, mediaBox: &defaultBox, nil)
        else { throw Failure.cannotWrite }
        for index in 0..<pageCount {
            try autoreleasepool {
                guard let image = page(index).flatMap(ScanComposer.scaled),
                      let encoded = ScanComposer.jpeg(image),
                      let provider = CGDataProvider(data: encoded as CFData),
                      let embedded = CGImage(jpegDataProviderSource: provider, decode: nil, shouldInterpolate: true, intent: .defaultIntent)
                else { throw Failure.unreadableImage }
                var box = CGRect(origin: .zero, size: ScanComposer.pageSize(width: embedded.width, height: embedded.height))
                let boxData = withUnsafeBytes(of: &box) { Data($0) }
                let pageInfo: [String: Any] = [kCGPDFContextMediaBox as String: boxData]
                context.beginPDFPage(pageInfo as CFDictionary)
                context.draw(embedded, in: box)
                context.endPDFPage()
            }
        }
        context.closePDF()
        return output as Data
    }

    /// "Scan 2026-12-19 10.42.pdf", in local time.
    static func fileName(at date: Date = Date()) -> String {
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.dateFormat = "yyyy-MM-dd HH.mm"
        return "Scan \(formatter.string(from: date)).pdf"
    }

    /// Writes the PDF to a temporary file with a scan name and opens it the way a picked PDF opens,
    /// so the scan reader and Auto-fill run on it. The file is removed once read.
    @MainActor
    static func open(_ pdf: Data, model: AppModel) throws {
        let folder = FileManager.default.temporaryDirectory.appendingPathComponent("Scans", isDirectory: true)
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        let url = folder.appendingPathComponent(fileName())
        try pdf.write(to: url, options: .atomic)
        defer { try? FileManager.default.removeItem(at: url) }
        model.open(url: url)
    }

    // MARK: Pages

    /// Decodes an image file upright, no larger than maxPixels on its long edge.
    static func decode(_ data: Data) -> CGImage? {
        guard let source = CGImageSourceCreateWithData(data as CFData, nil) else { return nil }
        let options: [String: Any] = [
            kCGImageSourceCreateThumbnailFromImageAlways as String: true,
            kCGImageSourceCreateThumbnailWithTransform as String: true,
            kCGImageSourceThumbnailMaxPixelSize as String: maxPixels,
        ]
        return CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary)
    }

    /// The image itself if it is opaque and small enough. Otherwise a copy on white (JPEG has no transparency),
    /// scaled down to maxPixels on its long edge if it is larger.
    static func scaled(_ image: CGImage) -> CGImage? {
        let longEdge = max(image.width, image.height)
        let opaque = [CGImageAlphaInfo.none, .noneSkipFirst, .noneSkipLast].contains(image.alphaInfo)
        guard longEdge > maxPixels || !opaque else { return image }
        let factor = min(1, CGFloat(maxPixels) / CGFloat(longEdge))
        let width = max(1, Int((CGFloat(image.width) * factor).rounded()))
        let height = max(1, Int((CGFloat(image.height) * factor).rounded()))
        guard let space = CGColorSpace(name: CGColorSpace.sRGB),
              let context = CGContext(
                  data: nil, width: width, height: height, bitsPerComponent: 8, bytesPerRow: 0,
                  space: space, bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue
              )
        else { return nil }
        let rect = CGRect(x: 0, y: 0, width: width, height: height)
        context.setFillColor(gray: 1, alpha: 1)
        context.fill(rect)
        context.interpolationQuality = .high
        context.draw(image, in: rect)
        return context.makeImage()
    }

    private static func jpeg(_ image: CGImage) -> Data? {
        let data = NSMutableData()
        guard let destination = CGImageDestinationCreateWithData(data as CFMutableData, UTType.jpeg.identifier as CFString, 1, nil)
        else { return nil }
        let options: [String: Any] = [kCGImageDestinationLossyCompressionQuality as String: quality]
        CGImageDestinationAddImage(destination, image, options as CFDictionary)
        guard CGImageDestinationFinalize(destination) else { return nil }
        return data as Data
    }

    /// Page size in points: the image's shape, as large as fits in Letter (landscape Letter for wide images).
    private static func pageSize(width: Int, height: Int) -> CGSize {
        let w = CGFloat(width)
        let h = CGFloat(height)
        let target = w > h ? CGSize(width: letter.height, height: letter.width) : letter
        let scale = min(target.width / w, target.height / h)
        return CGSize(width: w * scale, height: h * scale)
    }
}

#if os(iOS)
extension ScanComposer {
    /// Document camera pages. They arrive upright; any other orientation is applied by ImageIO.
    static func pdf(images: [UIImage]) throws -> Data {
        try pdf(pageCount: images.count) { index in
            let image = images[index]
            if image.imageOrientation == .up, let cgImage = image.cgImage { return cgImage }
            return image.jpegData(compressionQuality: 1).flatMap(ScanComposer.decode)
        }
    }
}
#endif
