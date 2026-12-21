// Reads the words on a scanned page with Apple's text recognition (Vision), on the device, for the page's scan
// reader (src/pdf/ocr.ts). The page sends each page as a grayscale PGM picture and gets back every word with its box,
// in the shape tesseract.js gave it (OcrWord in src/engine/ocrLayout.ts): pixels from the top left, a confidence
// from 0 to 100, the line's baseline under the word, and a number shared by the words of one line.
import CoreGraphics
import Foundation
import Vision

enum TextReader {
    /// One word, as src/engine/ocrLayout.ts OcrWord reads it.
    private struct Word: Encodable {
        let text: String
        let conf: Double
        let x0: Double
        let y0: Double
        let x1: Double
        let y1: Double
        let baseline: Double
        let line: Int
    }

    /// The words of a PGM picture as JSON; "[]" when it cannot be read. `line` reads a single line of text.
    static func words(pgm: Data, line: Bool) async -> String {
        await Task.detached(priority: .userInitiated) { read(pgm: pgm, line: line) }.value
    }

    private static func read(pgm: Data, line: Bool) -> String {
        guard let image = picture(pgm) else { return "[]" }
        let width = Double(image.width)
        let height = Double(image.height)
        let request = VNRecognizeTextRequest()
        request.recognitionLevel = .accurate
        request.recognitionLanguages = ["en-US"]
        request.usesLanguageCorrection = !line
        do {
            try VNImageRequestHandler(cgImage: image, orientation: .up).perform([request])
        } catch {
            return "[]"
        }
        var out: [Word] = []
        for (index, observation) in (request.results ?? []).enumerated() {
            guard let best = observation.topCandidates(1).first else { continue }
            let text = best.string
            // The line's bottom edge, from its left end to its right, in pixels from the top.
            let left = observation.bottomLeft
            let right = observation.bottomRight
            func baseline(at x: Double) -> Double {
                let lx = left.x * width, rx = right.x * width
                let ly = (1 - left.y) * height, ry = (1 - right.y) * height
                return rx > lx ? ly + (x - lx) * (ry - ly) / (rx - lx) : max(ly, ry)
            }
            var start = text.startIndex
            while start < text.endIndex {
                guard let first = text[start...].firstIndex(where: { !$0.isWhitespace }) else { break }
                let end = text[first...].firstIndex(where: \.isWhitespace) ?? text.endIndex
                start = end
                guard let box = try? best.boundingBox(for: first..<end)?.boundingBox else { continue }
                let x0 = box.minX * width, x1 = box.maxX * width
                let y0 = (1 - box.maxY) * height, y1 = (1 - box.minY) * height
                out.append(Word(
                    text: String(text[first..<end]),
                    conf: Double(best.confidence) * 100,
                    x0: x0, y0: y0, x1: x1, y1: y1,
                    baseline: min(y1, baseline(at: (x0 + x1) / 2)),
                    line: index
                ))
            }
        }
        guard let data = try? JSONEncoder().encode(out), let json = String(data: data, encoding: .utf8) else { return "[]" }
        return json
    }

    /// A binary PGM ("P5", 8-bit) as a grayscale picture.
    private static func picture(_ pgm: Data) -> CGImage? {
        let bytes = [UInt8](pgm)
        var fields: [String] = []
        var i = 0
        var token = ""
        // Magic, width, height and maximum, separated by whitespace; the pixels start after the one that follows.
        while i < bytes.count, fields.count < 4 {
            let c = bytes[i]
            if c == 0x20 || c == 0x0A || c == 0x0D || c == 0x09 {
                if !token.isEmpty { fields.append(token); token = "" }
            } else {
                token.append(Character(UnicodeScalar(c)))
            }
            i += 1
        }
        guard fields.count == 4, fields[0] == "P5", let w = Int(fields[1]), let h = Int(fields[2]), fields[3] == "255",
              w > 0, h > 0, bytes.count - i >= w * h,
              let provider = CGDataProvider(data: Data(bytes[i..<(i + w * h)]) as CFData)
        else { return nil }
        return CGImage(
            width: w, height: h, bitsPerComponent: 8, bitsPerPixel: 8, bytesPerRow: w,
            space: CGColorSpaceCreateDeviceGray(), bitmapInfo: CGBitmapInfo(rawValue: CGImageAlphaInfo.none.rawValue),
            provider: provider, decode: nil, shouldInterpolate: false, intent: .defaultIntent
        )
    }
}
