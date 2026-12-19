// Ad Hoc (iPhone, iPad) and downloaded (Mac) builds never update on their own. Release builds carry the address
// of the install site's version.json (SuitUpUpdateURL in Info.plist, from SUITUP_UPDATE_URL in scripts/build.sh).
// At launch and on each return to the foreground, at most once an hour, the app reads it. A newer build shows an
// Update control on the library screen; tapping it starts the install. Nothing installs by itself. Development
// builds have no address and never check.
import Foundation
import Observation
import SwiftUI
#if os(iOS)
import UIKit
#else
import AppKit
#endif

/// install/version.json, written by scripts/build.sh.
struct LatestBuild: Decodable, Equatable, Sendable {
    /// Build number, yymmdd.HHMM in UTC: the same form as CFBundleVersion.
    let build: String
    /// itms-services link: iOS shows its install prompt.
    let ios: String
    /// The signed Mac app, zipped.
    let mac: String

    /// The install link for this platform.
    var installURL: URL? {
        #if os(iOS)
        URL(string: ios)
        #else
        URL(string: mac)
        #endif
    }
}

@MainActor
@Observable
final class UpdateCheck {
    /// A build newer than this one, once a check finds it.
    private(set) var available: LatestBuild?

    /// version.json on the install site; nil in development builds.
    private let source: URL?
    /// This build's CFBundleVersion.
    private let installed: String
    @ObservationIgnored private var lastCheck: Date?
    @ObservationIgnored private var checking = false

    private static let interval: TimeInterval = 60 * 60

    init(bundle: Bundle = .main) {
        let address = (bundle.object(forInfoDictionaryKey: "SuitUpUpdateURL") as? String ?? "")
            .trimmingCharacters(in: .whitespacesAndNewlines)
        source = address.hasPrefix("https://") ? URL(string: address) : nil
        installed = bundle.object(forInfoDictionaryKey: "CFBundleVersion") as? String ?? "0"
    }

    /// Reads version.json, unless this build has no address, a check is running, or the last one began under an hour ago.
    func checkIfDue() {
        guard let source, !checking else { return }
        if let lastCheck, Date().timeIntervalSince(lastCheck) < Self.interval { return }
        lastCheck = Date()
        checking = true
        Task { @MainActor in
            let latest = await Self.fetch(source)
            self.checking = false
            // Silent on any failure: keep whatever an earlier check found.
            guard let latest else { return }
            self.available = Self.isNewer(latest.build, than: self.installed) ? latest : nil
        }
    }

    /// iPhone / iPad: the system install prompt. Mac: the zip downloads.
    func install() {
        guard let url = available?.installURL else { return }
        #if os(iOS)
        UIApplication.shared.open(url, options: [:], completionHandler: nil)
        #else
        NSWorkspace.shared.open(url)
        #endif
    }

    /// Build numbers compared part by part as integers: "261219.1040" is newer than "261218.2359".
    /// Anything that is not dot-separated digits is never newer.
    nonisolated static func isNewer(_ remote: String, than local: String) -> Bool {
        guard let theirs = parts(remote) else { return false }
        let ours = parts(local) ?? []
        for index in 0..<max(theirs.count, ours.count) {
            let a = index < theirs.count ? theirs[index] : 0
            let b = index < ours.count ? ours[index] : 0
            if a != b { return a > b }
        }
        return false
    }

    nonisolated private static func parts(_ build: String) -> [Int]? {
        let pieces = build.trimmingCharacters(in: .whitespaces).split(separator: ".", omittingEmptySubsequences: false)
        guard !pieces.isEmpty else { return nil }
        var numbers: [Int] = []
        for piece in pieces {
            guard !piece.isEmpty, piece.allSatisfy({ $0.isASCII && $0.isWholeNumber }), let number = Int(piece) else { return nil }
            numbers.append(number)
        }
        return numbers
    }

    /// One uncached GET with a short timeout. nil on any failure.
    nonisolated private static func fetch(_ url: URL) async -> LatestBuild? {
        let config = URLSessionConfiguration.ephemeral
        config.urlCache = nil
        config.requestCachePolicy = .reloadIgnoringLocalCacheData
        config.timeoutIntervalForRequest = 10
        config.timeoutIntervalForResource = 15
        config.waitsForConnectivity = false
        let session = URLSession(configuration: config)
        defer { session.finishTasksAndInvalidate() }
        var request = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 10)
        request.setValue("no-cache", forHTTPHeaderField: "Cache-Control")
        do {
            let (data, response) = try await session.data(for: request)
            guard let http = response as? HTTPURLResponse, http.statusCode == 200 else { return nil }
            return try JSONDecoder().decode(LatestBuild.self, from: data)
        } catch {
            return nil
        }
    }
}

extension View {
    /// Checks for a newer build at launch and whenever the app comes back to the foreground.
    func checksForUpdates(_ updates: UpdateCheck) -> some View {
        modifier(UpdateSchedule(updates: updates))
    }
}

private struct UpdateSchedule: ViewModifier {
    let updates: UpdateCheck
    @Environment(\.scenePhase) private var scenePhase

    func body(content: Content) -> some View {
        content.onChange(of: scenePhase, initial: true) { _, phase in
            if phase == .active { updates.checkIfDue() }
        }
    }
}

/// "Update · 261219.1040" on the library screen while a newer build is out.
struct UpdateButton: View {
    let latest: LatestBuild
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            HStack(spacing: 8) {
                Image(systemName: "arrow.down.circle")
                    .font(.system(size: 15, weight: .semibold))
                    .foregroundStyle(Palette.accent)
                Text(verbatim: "Update · \(latest.build)")
                    .hudLabel(14, bold: true, relativeTo: .subheadline)
                    .foregroundStyle(Palette.text)
            }
            .padding(.horizontal, 16)
            .frame(minHeight: 40)
            .contentShape(Capsule())
            .hudGlass(Capsule())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(Text(verbatim: "Update to build \(latest.build)"))
    }
}
