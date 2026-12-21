// The page the app shows (the web app, served by LocalServer) updates without a new app build. Release builds carry
// the address of the website's web.json (SuitUpWebURL in Info.plist, from SUITUP_WEB_URL in scripts/build.sh), which
// scripts/web-manifest.mjs writes on every web build. At launch and on each return to the foreground, at most once
// every 10 minutes, the app reads it. A page built later than the one in use, for a bridge this app speaks, is put
// together in Application Support: files the app already has (same path and SHA-256) are copied from the page in
// use, the rest are downloaded from the website and checked against their size and SHA-256. Only a complete copy is
// moved into place. AppModel serves it from the next page load: at once when no document is open, otherwise once the
// document closes. The page built into the app stays as the fallback, and a newer app build's own page wins over an
// older download. Development builds have no address and never update.
import CryptoKit
import Foundation

/// web.json, as scripts/web-manifest.mjs writes it.
struct WebManifest: Codable, Sendable {
    struct File: Codable, Sendable {
        let path: String
        let sha256: String
        let size: Int
    }

    /// Named by the files' contents: two builds of the same code share it.
    let version: String
    /// The page-app contract the page speaks (BRIDGE in scripts/web-manifest.mjs).
    let bridge: Int
    /// UTC, as JavaScript's toISOString() writes it ("2026-12-21T17:11:09.276Z"), so later sorts higher as text.
    let built: String
    let files: [File]
}

/// A copy of the page on disk: its folder and, when it has one, its web.json. (Not WebKit's WebPage.)
struct PageCopy: Sendable {
    let root: URL
    let manifest: WebManifest?

    /// When it was built; "" for a page without web.json, which any page with one is newer than.
    var built: String { manifest?.built ?? "" }
}

@MainActor
final class WebUpdate {
    /// The page-app contract this app speaks. Raise it together with BRIDGE in scripts/web-manifest.mjs.
    nonisolated static let bridge = 1

    /// The newest complete page on disk: the one served, or one waiting for AppModel to serve it.
    private(set) var current: PageCopy
    /// web.json on the website; nil in development builds.
    private let source: URL?
    private var lastCheck: Date?
    private var checking = false

    private static let interval: TimeInterval = 10 * 60

    /// Files the website has that the app never loads: scripts/build-web.sh leaves them out of the app as well.
    nonisolated private static let skipped: Set<String> = ["ocr/tesseract-core-lstm.js", "ocr/tesseract-core-lstm.wasm"]

    init(bundled: URL, bundle: Bundle = .main) {
        let address = (bundle.object(forInfoDictionaryKey: "SuitUpWebURL") as? String ?? "")
            .trimmingCharacters(in: .whitespacesAndNewlines)
        source = address.hasPrefix("https://") ? URL(string: address) : nil
        current = Self.newest(bundled: bundled)
        Self.prune(keeping: current.root)
    }

    /// Looks for a newer page on the website, unless this build has no address, a look is running, or the last one
    /// began under 10 minutes ago. Returns the new page once it is complete on disk, for the caller to serve.
    func checkIfDue() async -> PageCopy? {
        guard let source, !checking, !SelfTest.isOn else { return nil }
        if let lastCheck, Date().timeIntervalSince(lastCheck) < Self.interval { return nil }
        lastCheck = Date()
        checking = true
        defer { checking = false }
        guard let page = await Self.download(from: source, over: current) else { return nil }
        current = page
        return page
    }

    /// The page to serve at launch: the one built into the app, or a complete download built later for a bridge
    /// this app speaks.
    nonisolated static func newest(bundled: URL) -> PageCopy {
        var best = PageCopy(root: bundled, manifest: manifest(at: bundled))
        guard let folder = folder(),
              let entries = try? FileManager.default.contentsOfDirectory(at: folder, includingPropertiesForKeys: nil)
        else { return best }
        for entry in entries where !entry.lastPathComponent.hasPrefix(".") {
            guard let found = manifest(at: entry), found.bridge <= bridge, found.built > best.built,
                  FileManager.default.fileExists(atPath: entry.appendingPathComponent("index.html").path)
            else { continue }
            best = PageCopy(root: entry, manifest: found)
        }
        return best
    }

    /// Deletes every downloaded page but `root` (and a download in progress, kept in ".staging").
    nonisolated static func prune(keeping root: URL) {
        guard let folder = folder(),
              let entries = try? FileManager.default.contentsOfDirectory(at: folder, includingPropertiesForKeys: nil)
        else { return }
        let keep = root.resolvingSymlinksInPath().standardizedFileURL.path
        for entry in entries where !entry.lastPathComponent.hasPrefix(".") {
            if entry.resolvingSymlinksInPath().standardizedFileURL.path != keep {
                try? FileManager.default.removeItem(at: entry)
            }
        }
    }

    nonisolated static func manifest(at root: URL) -> WebManifest? {
        guard let data = try? Data(contentsOf: root.appendingPathComponent("web.json")) else { return nil }
        return try? JSONDecoder().decode(WebManifest.self, from: data)
    }

    // MARK: Download

    /// Puts the website's page together on disk when it is newer than `base` and speaks this app's bridge.
    nonisolated private static func download(from source: URL, over base: PageCopy) async -> PageCopy? {
        let session = makeSession()
        defer { session.finishTasksAndInvalidate() }
        guard let fetched = await fetchManifest(source, session) else { return nil }
        let remote = fetched.manifest
        guard remote.bridge <= bridge, remote.version != base.manifest?.version, remote.built > base.built,
              isSafe(remote), let folder = folder()
        else { return nil }
        let fm = FileManager.default
        let destination = folder.appendingPathComponent(remote.version, isDirectory: true)
        // The same version is the same files: a page put together earlier needs nothing more.
        if fm.fileExists(atPath: destination.appendingPathComponent("web.json").path) {
            return PageCopy(root: destination, manifest: manifest(at: destination) ?? remote)
        }
        let staging = folder.appendingPathComponent(".staging", isDirectory: true)
        try? fm.removeItem(at: staging)
        let have = Dictionary(base.manifest?.files.map { ($0.path, $0.sha256) } ?? [], uniquingKeysWith: { first, _ in first })
        do {
            try fm.createDirectory(at: staging, withIntermediateDirectories: true)
            for file in remote.files where !skipped.contains(file.path) {
                let target = staging.appendingPathComponent(file.path)
                try fm.createDirectory(at: target.deletingLastPathComponent(), withIntermediateDirectories: true)
                let local = base.root.appendingPathComponent(file.path)
                if have[file.path] == file.sha256, fm.fileExists(atPath: local.path) {
                    try fm.copyItem(at: local, to: target)
                    continue
                }
                guard let url = URL(string: file.path, relativeTo: source)?.absoluteURL,
                      url.scheme == "https", url.host == source.host
                else { throw WebUpdateError.path }
                let bytes = try await get(url, session)
                guard bytes.count == file.size, hex(SHA256.hash(data: bytes)) == file.sha256 else {
                    throw WebUpdateError.mismatch
                }
                try bytes.write(to: target)
            }
            // web.json last: a folder with it is complete.
            try fetched.data.write(to: staging.appendingPathComponent("web.json"))
            try? fm.removeItem(at: destination)
            try fm.moveItem(at: staging, to: destination)
            return PageCopy(root: destination, manifest: remote)
        } catch {
            try? fm.removeItem(at: staging)
            return nil
        }
    }

    /// Application Support/<bundle id>/WebPages, made on first use and left out of backups (the website has it all).
    nonisolated private static func folder() -> URL? {
        let fm = FileManager.default
        guard let support = try? fm.url(for: .applicationSupportDirectory, in: .userDomainMask, appropriateFor: nil, create: true)
        else { return nil }
        var url = support
            .appendingPathComponent(Bundle.main.bundleIdentifier ?? "SuitUp", isDirectory: true)
            .appendingPathComponent("WebPages", isDirectory: true)
        do {
            try fm.createDirectory(at: url, withIntermediateDirectories: true)
            var values = URLResourceValues()
            values.isExcludedFromBackup = true
            try url.setResourceValues(values)
        } catch {
            return nil
        }
        return url
    }

    nonisolated private static func makeSession() -> URLSession {
        let config = URLSessionConfiguration.ephemeral
        config.urlCache = nil
        config.requestCachePolicy = .reloadIgnoringLocalCacheData
        config.timeoutIntervalForRequest = 30
        config.timeoutIntervalForResource = 300
        config.waitsForConnectivity = false
        return URLSession(configuration: config)
    }

    nonisolated private static func fetchManifest(_ url: URL, _ session: URLSession) async -> (data: Data, manifest: WebManifest)? {
        guard let data = try? await get(url, session), data.count <= 2 << 20,
              let manifest = try? JSONDecoder().decode(WebManifest.self, from: data)
        else { return nil }
        return (data, manifest)
    }

    /// One uncached GET that must answer 200.
    nonisolated private static func get(_ url: URL, _ session: URLSession) async throws -> Data {
        var request = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 30)
        request.setValue("no-cache", forHTTPHeaderField: "Cache-Control")
        let (data, response) = try await session.data(for: request)
        guard let http = response as? HTTPURLResponse, http.statusCode == 200 else { throw WebUpdateError.status }
        return data
    }

    nonisolated private static func hex(_ digest: SHA256.Digest) -> String {
        digest.map { String(format: "%02x", $0) }.joined()
    }

    // MARK: Checks on web.json

    /// A version, timestamp, sizes and file paths a page can have: plain relative paths inside its folder, no
    /// duplicates, index.html among them and web.json not.
    nonisolated private static func isSafe(_ manifest: WebManifest) -> Bool {
        let paths = manifest.files.map(\.path)
        guard (6...64).contains(manifest.version.utf8.count), manifest.version.utf8.allSatisfy(Self.isHex),
              isTimestamp(manifest.built),
              (1...5_000).contains(paths.count), Set(paths).count == paths.count,
              paths.contains("index.html"), !paths.contains("web.json")
        else { return false }
        var total = 0
        for file in manifest.files {
            guard isSafePath(file.path), file.sha256.utf8.count == 64, file.sha256.utf8.allSatisfy(Self.isHex),
                  (0...(64 << 20)).contains(file.size)
            else { return false }
            total += file.size
        }
        return total <= 256 << 20
    }

    /// Letters, digits, ".", "_" and "-" between slashes; no empty part and no part starting with a dot.
    nonisolated private static func isSafePath(_ path: String) -> Bool {
        guard !path.isEmpty, path.utf8.count <= 200 else { return false }
        return path.split(separator: "/", omittingEmptySubsequences: false).allSatisfy { part in
            !part.isEmpty && part.first != "." && part.utf8.allSatisfy { byte in
                (48...57).contains(byte) || (65...90).contains(byte) || (97...122).contains(byte)
                    || byte == UInt8(ascii: ".") || byte == UInt8(ascii: "_") || byte == UInt8(ascii: "-")
            }
        }
    }

    /// "2026-12-21T17:11:09.276Z": digits and "-:.TZ", ending in Z.
    nonisolated private static func isTimestamp(_ text: String) -> Bool {
        let bytes = Array(text.utf8)
        guard (20...24).contains(bytes.count), bytes.last == UInt8(ascii: "Z") else { return false }
        return bytes.allSatisfy { byte in
            (48...57).contains(byte) || byte == UInt8(ascii: "-") || byte == UInt8(ascii: ":")
                || byte == UInt8(ascii: ".") || byte == UInt8(ascii: "T") || byte == UInt8(ascii: "Z")
        }
    }

    nonisolated private static func isHex(_ byte: UInt8) -> Bool {
        (48...57).contains(byte) || (97...102).contains(byte)
    }
}

private enum WebUpdateError: Error {
    case path, status, mismatch
}
