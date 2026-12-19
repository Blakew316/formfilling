// Coordinated file access under Sync/ in the iCloud container, for CloudSync.
// Every method blocks (NSFileCoordinator waits for iCloud and other writers, and the first container
// lookup can take seconds), so they are called only on CloudSync's own queue, never on the main thread.
import CryptoKit
import Foundation
import os
#if os(macOS)
import Security
#endif

private let log = Logger(subsystem: "com.blakew316.suitup", category: "icloud")

/// Lets a coordinator accessor hand a value back, whether or not the compiler treats the accessor as concurrent.
private final class Box<Value>: @unchecked Sendable {
    var value: Value

    init(_ value: Value) {
        self.value = value
    }
}

struct CloudFiles: Sendable {
    static let containerID = "iCloud.com.blakew316.suitup"
    static let profilesKey = "profiles.json"
    private static let folders = ["docs", "pdf", "tombstones"]

    /// Sync/ in the container. Outside Documents/, so the Files app never shows it.
    let root: URL

    /// Finds the container and makes the folders. Nil when iCloud is signed out or the build has no iCloud entitlement.
    static func open() -> CloudFiles? {
        let manager = FileManager.default
        guard let container = manager.url(forUbiquityContainerIdentifier: containerID) else { return nil }
        let root = container.appending(component: "Sync", directoryHint: .isDirectory)
        do {
            for folder in folders {
                try manager.createDirectory(at: root.appending(component: folder, directoryHint: .isDirectory), withIntermediateDirectories: true)
            }
        } catch {
            log.error("folders: \(error.localizedDescription, privacy: .public)")
            return nil
        }
        return CloudFiles(root: root)
    }

    #if os(macOS)
    /// The Mac build carries the iCloud entitlement only when signed with Developer ID (native/scripts/build.sh).
    static var signedForICloud: Bool {
        guard let task = SecTaskCreateFromSelf(nil) else { return false }
        return SecTaskCopyValueForEntitlement(task, "com.apple.developer.icloud-services" as CFString, nil) != nil
    }
    #endif

    static func docKey(_ id: String) -> String { "docs/\(id).json" }
    static func tombstoneKey(_ id: String) -> String { "tombstones/\(id).json" }
    static func pdfKey(_ sha: String) -> String { "pdf/\(sha).pdf" }

    /// The key ("docs/<id>.json", "pdf/<sha>.pdf", "tombstones/<id>.json" or "profiles.json") of a file under Sync/.
    /// Matched on the last path components, so /var and /private/var spellings of the container agree.
    static func key(for url: URL) -> String? {
        let parts = url.standardizedFileURL.pathComponents
        guard let name = parts.last else { return nil }
        if parts.count >= 2, parts[parts.count - 2] == "Sync", name == profilesKey { return name }
        guard parts.count >= 3, parts[parts.count - 3] == "Sync" else { return nil }
        let folder = parts[parts.count - 2]
        guard folders.contains(folder) else { return nil }
        return "\(folder)/\(name)"
    }

    /// The document id in a "docs/" or "tombstones/" key.
    static func id(in key: String) -> String? {
        guard key.hasPrefix("docs/") || key.hasPrefix("tombstones/"), key.hasSuffix(".json"),
              let slash = key.firstIndex(of: "/")
        else { return nil }
        let name = key[key.index(after: slash)...]
        return String(name.dropLast(".json".count))
    }

    static func fingerprint(_ data: Data) -> String {
        SHA256.hash(data: data).map { String(format: "%02x", $0) }.joined()
    }

    func url(_ key: String) -> URL {
        root.appending(path: key, directoryHint: .notDirectory)
    }

    func read(_ key: String) throws -> Data {
        let result = Box<Result<Data, any Error>>(.failure(CocoaError(.fileReadUnknown)))
        var coordination: NSError?
        NSFileCoordinator(filePresenter: nil).coordinate(readingItemAt: url(key), options: [], error: &coordination) { actual in
            do {
                result.value = .success(try Data(contentsOf: actual))
            } catch {
                result.value = .failure(error)
            }
        }
        if let coordination { throw coordination }
        return try result.value.get()
    }

    func write(_ data: Data, to key: String) throws {
        let failure = Box<(any Error)?>(nil)
        var coordination: NSError?
        NSFileCoordinator(filePresenter: nil).coordinate(writingItemAt: url(key), options: .forReplacing, error: &coordination) { actual in
            do {
                try data.write(to: actual, options: .atomic)
            } catch {
                failure.value = error
            }
        }
        if let coordination { throw coordination }
        if let error = failure.value { throw error }
    }

    func delete(_ key: String) throws {
        let failure = Box<(any Error)?>(nil)
        var coordination: NSError?
        NSFileCoordinator(filePresenter: nil).coordinate(writingItemAt: url(key), options: .forDeleting, error: &coordination) { actual in
            do {
                try FileManager.default.removeItem(at: actual)
            } catch {
                // Already gone is fine.
                if (error as? CocoaError)?.code != .fileNoSuchFile { failure.value = error }
            }
        }
        if let coordination { throw coordination }
        if let error = failure.value { throw error }
    }

    func startDownloading(_ key: String) {
        do {
            try FileManager.default.startDownloadingUbiquitousItem(at: url(key))
        } catch {
            log.error("download \(key, privacy: .public): \(error.localizedDescription, privacy: .public)")
        }
    }

    /// True when the file exists here, downloaded or as an iCloud placeholder.
    func exists(_ key: String) -> Bool {
        let file = url(key)
        let manager = FileManager.default
        if manager.fileExists(atPath: file.path(percentEncoded: false)) { return true }
        let placeholder = file.deletingLastPathComponent().appending(component: ".\(file.lastPathComponent).icloud", directoryHint: .notDirectory)
        return manager.fileExists(atPath: placeholder.path(percentEncoded: false))
    }

    /// Settles an iCloud conflict. `choose` picks the winner among the current contents (index 0) and each
    /// conflicting version; the winner becomes the file and the other versions are discarded.
    /// Returns every version's contents, the winner first.
    func resolveConflict(_ key: String, choose: @escaping @Sendable ([Data]) -> Int) throws -> [Data] {
        let result = Box<Result<[Data], any Error>>(.success([]))
        var coordination: NSError?
        NSFileCoordinator(filePresenter: nil).coordinate(writingItemAt: url(key), options: .forReplacing, error: &coordination) { actual in
            do {
                let conflicts = NSFileVersion.unresolvedConflictVersionsOfItem(at: actual) ?? []
                var contents = [try Data(contentsOf: actual)]
                var versions: [NSFileVersion] = []
                for version in conflicts {
                    guard let data = try? Data(contentsOf: version.url) else { continue }
                    contents.append(data)
                    versions.append(version)
                }
                let pick = min(max(choose(contents), 0), contents.count - 1)
                if pick > 0 { _ = try versions[pick - 1].replaceItem(at: actual, options: []) }
                for version in conflicts { version.isResolved = true }
                try NSFileVersion.removeOtherVersionsOfItem(at: actual)
                let winner = contents.remove(at: pick)
                result.value = .success([winner] + contents)
            } catch {
                result.value = .failure(error)
            }
        }
        if let coordination { throw coordination }
        return try result.value.get()
    }
}
