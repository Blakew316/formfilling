// Self-test mode, used by native/scripts/build.sh: launched with `-SuitUpSelfTest YES`, the app runs
// src/native/selfTest.ts in its web view, prints one "SUITUP-SELFTEST PASS|FAIL …" line and exits.
// It runs on its own port in a non-persistent data store, with iCloud, the update check and the lock off,
// so a run never touches saved documents or a copy of the app that is already open.
import Foundation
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
