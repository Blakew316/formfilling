// Scan a driver license once to fill Details: the camera reads the PDF417 barcode on the back of a US or Canadian
// license (the AAMVA layout every issuer prints), on the device, and its name, birth date, license number, address
// and description go into the saved details. Nothing leaves the phone. iPhone and iPad only; the Mac has no camera
// scanner.
import SwiftUI
#if os(iOS)
import Vision
import VisionKit
#endif

/// What a license's barcode says, in the forms Details keeps.
struct LicenseData: Equatable, Sendable {
    var first = ""
    var middle = ""
    var last = ""
    /// MM/DD/YYYY.
    var birth = ""
    var number = ""
    var street = ""
    var city = ""
    var state = ""
    var zip = ""
    /// 5'9"
    var height = ""
    /// 180 lb
    var weight = ""
    var eyes = ""
    var hair = ""

    /// Reads the AAMVA data elements ("DCSSMITH", "DAQD1234562") out of a barcode's text; nil when it is no license.
    init?(barcode text: String) {
        var found: [String: String] = [:]
        for raw in text.components(separatedBy: CharacterSet.newlines) {
            var line = raw.trimmingCharacters(in: .whitespaces)
            // The first element shares its line with the header ("ANSI 636014080102DL00410288ZC03290024DLDAQD123").
            if let header = line.range(of: "DLDAQ") { line = String(line[line.index(header.lowerBound, offsetBy: 2)...]) }
            guard line.count > 3 else { continue }
            let code = String(line.prefix(3))
            guard Self.codes.contains(code), found[code] == nil else { continue }
            found[code] = String(line.dropFirst(3)).trimmingCharacters(in: .whitespaces)
        }
        guard found["DAQ"] != nil || found["DCS"] != nil else { return nil }
        let name = { (s: String?) in Self.calm(s ?? "") }
        first = name(found["DAC"] ?? found["DCT"]?.components(separatedBy: CharacterSet(charactersIn: ", ")).first)
        middle = name(found["DAD"])
        last = name(found["DCS"])
        birth = Self.date(found["DBB"] ?? "")
        number = found["DAQ"] ?? ""
        street = name([found["DAG"], found["DAH"]].compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: " "))
        city = name(found["DAI"])
        state = found["DAJ"] ?? ""
        zip = String((found["DAK"] ?? "").prefix(5)).trimmingCharacters(in: .whitespaces)
        height = Self.height(found["DAU"] ?? "")
        weight = Int((found["DAW"] ?? "").filter(\.isNumber)).map { "\($0) lb" } ?? ""
        eyes = Self.colors[found["DAY"] ?? ""] ?? ""
        hair = Self.colors[found["DAZ"] ?? ""] ?? ""
    }

    var fullName: String {
        [first, middle, last].filter { !$0.isEmpty }.joined(separator: " ")
    }

    /// The elements read; the rest of the barcode (issue dates, document discriminators) is left alone.
    private static let codes: Set<String> = ["DCS", "DAC", "DCT", "DAD", "DBB", "DAQ", "DAG", "DAH", "DAI", "DAJ", "DAK", "DAU", "DAW", "DAY", "DAZ"]

    /// Eye and hair colour codes, as words.
    private static let colors: [String: String] = [
        "BLK": "Black", "BLU": "Blue", "BRO": "Brown", "GRY": "Gray", "GRN": "Green", "HAZ": "Hazel", "MAR": "Maroon",
        "PNK": "Pink", "DIC": "Dichromatic", "BAL": "Bald", "BLN": "Blond", "RED": "Red", "SDY": "Sandy", "WHI": "White",
    ]

    /// "SMITH" as "Smith".
    private static func calm(_ s: String) -> String {
        s.trimmingCharacters(in: .whitespaces).lowercased().capitalized
    }

    /// MMDDCCYY (US) or CCYYMMDD (Canada) as MM/DD/YYYY.
    private static func date(_ s: String) -> String {
        let d = Array(s.filter(\.isNumber))
        guard d.count == 8 else { return "" }
        let us = Int(String(d[0...3])).map { $0 <= 1231 } ?? true
        let (m, day, y) = us ? (d[0...1], d[2...3], d[4...7]) : (d[4...5], d[6...7], d[0...3])
        return "\(String(m))/\(String(day))/\(String(y))"
    }

    /// "069 IN" as 5'9"; "175 CM" as 175 cm.
    private static func height(_ s: String) -> String {
        guard let n = Int(s.filter(\.isNumber)), n > 0 else { return "" }
        return s.uppercased().contains("CM") ? "\(n) cm" : "\(n / 12)'\(n % 12)\""
    }
}

extension Profile {
    /// Fills Details from a license: what only the license says (number, birth date, description) is replaced, the
    /// name and home address only where Details has none. Returns how many details changed.
    mutating func fill(from license: LicenseData) -> Int {
        var changed = 0
        func put(_ key: String, _ value: String, always: Bool) {
            guard !value.isEmpty, always || self[key].isEmpty, self[key] != value else { return }
            self[key] = value
            changed += 1
        }
        put("license", license.number, always: true)
        put("licenseState", license.state, always: true)
        put("dob", license.birth, always: true)
        put("height", license.height, always: true)
        put("weight", license.weight, always: true)
        put("eyeColor", license.eyes, always: true)
        put("hairColor", license.hair, always: true)
        put("fullName", license.fullName, always: false)
        put("street", license.street, always: false)
        put("city", license.city, always: false)
        put("state", license.state, always: false)
        put("zip", license.zip, always: false)
        return changed
    }
}

enum LicenseScanner {
    /// The camera can read barcodes here: iPhone or iPad with a camera, camera allowed. Never on the Mac.
    @MainActor static var isAvailable: Bool {
        #if os(iOS)
        DataScannerViewController.isSupported
        #else
        false
        #endif
    }
}

#if os(iOS)
/// The camera, looking for the barcode on the back of a license. Calls `found` once with the first license read.
struct LicenseScanView: UIViewControllerRepresentable {
    let found: (LicenseData) -> Void

    func makeUIViewController(context: Context) -> DataScannerViewController {
        let scanner = DataScannerViewController(
            recognizedDataTypes: [.barcode(symbologies: [.pdf417])],
            qualityLevel: .accurate,
            isHighlightingEnabled: true
        )
        scanner.delegate = context.coordinator
        return scanner
    }

    func updateUIViewController(_ scanner: DataScannerViewController, context: Context) {
        if !scanner.isScanning { try? scanner.startScanning() }
    }

    static func dismantleUIViewController(_ scanner: DataScannerViewController, coordinator: Coordinator) {
        scanner.stopScanning()
    }

    func makeCoordinator() -> Coordinator { Coordinator(found: found) }

    @MainActor
    final class Coordinator: NSObject, DataScannerViewControllerDelegate {
        let found: (LicenseData) -> Void
        private var done = false

        init(found: @escaping (LicenseData) -> Void) { self.found = found }

        func dataScanner(_ dataScanner: DataScannerViewController, didAdd addedItems: [RecognizedItem], allItems: [RecognizedItem]) {
            guard !done else { return }
            for item in addedItems {
                guard case .barcode(let code) = item, let text = code.payloadStringValue, let license = LicenseData(barcode: text) else { continue }
                done = true
                dataScanner.stopScanning()
                found(license)
                return
            }
        }
    }
}
#endif

/// The camera full screen with a hint and Cancel, for the Details screen.
struct LicenseScanSheet: View {
    let found: (LicenseData) -> Void
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        ZStack(alignment: .bottom) {
            #if os(iOS)
            LicenseScanView { license in
                found(license)
                dismiss()
            }
            .ignoresSafeArea()
            #endif
            VStack(spacing: 12) {
                Text("Point at the barcode on the back of your license")
                    .font(.subheadline.weight(.medium))
                    .multilineTextAlignment(.center)
                    .foregroundStyle(Palette.text)
                    .padding(.horizontal, 16)
                    .padding(.vertical, 10)
                    .hudGlass(Capsule(), interactive: false)
                Button("Cancel") { dismiss() }
                    .buttonStyle(.glass)
                    .controlSize(.large)
            }
            .padding(.bottom, 24)
            .padding(.horizontal, 16)
        }
    }
}
