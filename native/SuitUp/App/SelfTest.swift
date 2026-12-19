// Self-test mode, used by native/scripts/build.sh: launched with `-SuitUpSelfTest YES`, the app runs
// src/native/selfTest.ts in its web view, prints one "SUITUP-SELFTEST PASS|FAIL …" line and exits.
// It runs on its own port in a non-persistent data store, with iCloud, the update check and the lock off,
// so a run never touches saved documents or a copy of the app that is already open.
// Showcase mode (iPhone and iPad, `-SuitUpShowcase YES`) is the screenshot setup build.sh runs after it.
import Foundation
#if os(iOS)
import UIKit
#endif
import WebKit

enum SelfTest {
    /// From the arguments domain of UserDefaults, so `-SuitUpSelfTest YES` turns it on.
    static let isOn = UserDefaults.standard.bool(forKey: "SuitUpSelfTest")
    /// `-SuitUpSelfTestPort N`: build.sh hands each run a free port. Simulator apps share the Mac's loopback, so a
    /// fixed port can still be held by the previous run (or anything else) and the page would never load.
    static let port: UInt16 = {
        let asked = UserDefaults.standard.integer(forKey: "SuitUpSelfTestPort")
        return (1024...65535).contains(asked) ? UInt16(asked) : 41740
    }()
    /// The page's own deadline is per step; this one catches a page that never loads.
    static let limit: TimeInterval = 240

    /// Adds the flag the page checks at startup and the handler that receives the result.
    @MainActor static func install(in content: WKUserContentController) {
        guard isOn else { return }
        content.addUserScript(WKUserScript(source: "window.__suitupSelfTest = true;", injectionTime: .atDocumentStart, forMainFrameOnly: true))
        content.add(ResultHandler(), name: "suitupSelfTest")
        DispatchQueue.main.asyncAfter(deadline: .now() + limit) {
            finish("SUITUP-SELFTEST FAIL no result after \(Int(limit))s", code: 2)
        }
    }

    static func finish(_ line: String, code: Int32) -> Never {
        FileHandle.standardOutput.write(Data((line + "\n").utf8))
        exit(code)
    }
}

private struct SelfTestReport: Decodable {
    struct Step: Decodable {
        let name: String
        let ms: Int
        let detail: String
    }

    let ok: Bool
    let steps: [Step]
    let error: String?
}

@MainActor
private final class ResultHandler: NSObject, WKScriptMessageHandler {
    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        guard let text = message.body as? String,
              let report = try? JSONDecoder().decode(SelfTestReport.self, from: Data(text.utf8))
        else { SelfTest.finish("SUITUP-SELFTEST FAIL unreadable result", code: 1) }
        let steps = report.steps.map { "\($0.name) \($0.ms)ms (\($0.detail))" }.joined(separator: " · ")
        if report.ok { SelfTest.finish("SUITUP-SELFTEST PASS \(steps)", code: 0) }
        SelfTest.finish("SUITUP-SELFTEST FAIL \(report.error ?? "unknown") · \(steps)", code: 1)
    }
}

#if os(iOS)
/// Screenshot mode, used by native/scripts/build.sh after the self-test passes: launched in the Simulator with
/// `-SuitUpShowcase YES`, the app puts a two-page sample in an empty library, opens it, goes back to Documents and
/// prints "SUITUP-SHOWCASE READY" for the script to take its screenshots. Does nothing without the flag.
enum Showcase {
    static let isOn = UserDefaults.standard.bool(forKey: "SuitUpShowcase")

    @MainActor static func run(_ model: AppModel) async {
        guard isOn else { return }
        guard await wait(seconds: 60, until: { model.ready }) else { return say("SUITUP-SHOWCASE FAIL page not ready") }
        // A library left from an earlier run is shown as it is; an empty one gets the sample.
        if await !wait(seconds: 3, until: { !model.docs.isEmpty }) {
            model.open(name: "Rental-Application.pdf", data: samplePDF())
            guard await wait(seconds: 60, until: { model.app.open }) else { return say("SUITUP-SHOWCASE FAIL sample did not open") }
            model.back()
            guard await wait(seconds: 30, until: { !model.app.open && !model.docs.isEmpty }) else {
                return say("SUITUP-SHOWCASE FAIL sample not in the library")
            }
        }
        // Lets the thumbnail decode and any toast from opening the sample go.
        try? await Task.sleep(for: .seconds(4))
        say("SUITUP-SHOWCASE READY")
    }

    /// Checks `condition` every 0.2 s until it holds (true) or `seconds` pass (false).
    @MainActor private static func wait(seconds: Double, until condition: () -> Bool) async -> Bool {
        let deadline = Date.now.addingTimeInterval(seconds)
        while !condition() {
            if Date.now > deadline { return false }
            try? await Task.sleep(for: .milliseconds(200))
        }
        return true
    }

    private static func say(_ line: String) {
        FileHandle.standardOutput.write(Data((line + "\n").utf8))
    }

    /// A rental-application style form with labelled blank lines, drawn here so the showcase needs no file.
    @MainActor private static func samplePDF() -> Data {
        let title: [NSAttributedString.Key: Any] = [.font: UIFont.boldSystemFont(ofSize: 18)]
        let label: [NSAttributedString.Key: Any] = [.font: UIFont.systemFont(ofSize: 11)]
        let rows = ["Last name", "First name", "Phone", "Email", "Street address", "City", "State", "ZIP", "Employer", "Monthly income", "Date"]
        let renderer = UIGraphicsPDFRenderer(bounds: CGRect(x: 0, y: 0, width: 612, height: 792))
        return renderer.pdfData { context in
            for number in 1...2 {
                context.beginPage()
                ("APPLICATION FOR RENTAL" as NSString).draw(at: CGPoint(x: 72, y: 64), withAttributes: title)
                ("Page \(number) of 2" as NSString).draw(at: CGPoint(x: 72, y: 92), withAttributes: label)
                let lines = UIBezierPath()
                for (index, name) in rows.enumerated() {
                    let y = 140 + CGFloat(index) * 52
                    (name as NSString).draw(at: CGPoint(x: 72, y: y), withAttributes: label)
                    lines.move(to: CGPoint(x: 72, y: y + 32))
                    lines.addLine(to: CGPoint(x: 540, y: y + 32))
                }
                lines.lineWidth = 0.8
                UIColor.black.setStroke()
                lines.stroke()
            }
        }
    }
}
#endif
