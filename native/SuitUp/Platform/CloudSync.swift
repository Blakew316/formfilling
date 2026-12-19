// iCloud sync of the document library and signer profiles between the owner's iPhone, iPad and Mac.
//
// iCloud Documents (not CloudKit), container iCloud.com.blakew316.suitup, under Sync/ (outside
// Documents/, so the Files app never shows it):
//   Sync/docs/<docId>.json        a document without its PDF (SyncDoc in src/state/sync.ts), with updatedAt
//   Sync/pdf/<sha256>.pdf         PDF bytes, stored once per content so autosaves never upload them again
//   Sync/tombstones/<docId>.json  {"id","deletedAt"}: keeps a deleted document from coming back
//   Sync/profiles.json            signer profiles and removed profile ids
//
// The page's IndexedDB stays the source of truth on each device and makes every merge decision
// (src/state/sync.ts). This side keeps the newer copy of each record, never lets a record older than its
// tombstone back in, asks the page for a PDF only when iCloud lacks that hash, writes the profiles file
// only over the version the page last merged, and tells the page what other devices changed.
//
// Signed out of iCloud, or a build without the iCloud entitlement (the Mac build signed without
// Developer ID): the container is nil and sync is Unavailable. Nothing is sent anywhere else.
import Foundation
import Observation
import os

private let log = Logger(subsystem: "com.blakew316.suitup", category: "icloud")

enum CloudStatus: Equatable, Sendable {
    case off
    case unavailable
    case syncing
    case synced

    var title: String {
        switch self {
        case .off: "Off"
        case .unavailable: "Unavailable"
        case .syncing: "Syncing…"
        case .synced: "Synced"
        }
    }
}

struct CloudTombstone: Codable, Equatable, Sendable {
    let id: String
    let deletedAt: Double
}

/// Sync messages the page posts (src/state/sync.ts). Parsed by BridgeMessage for types starting with "sync".
enum SyncMessage: Sendable {
    /// The page's sync client is listening and wants everything iCloud holds.
    case hello
    /// Document records as JSON text, written as they are.
    case docs([String])
    case pdf(sha: String, data: Data)
    case tombstones([CloudTombstone])
    /// The merged profiles file, and the fingerprint of the version it was merged with.
    case profiles(json: String, base: String)
    /// PDFs the page needs to store documents from other devices.
    case want([String])

    private struct Docs: Decodable { let docs: [String] }
    private struct Pdf: Decodable { let sha: String }
    private struct Tombstones: Decodable { let tombstones: [CloudTombstone] }
    private struct Profiles: Decodable { let json: String; let base: String }
    private struct Want: Decodable { let pdfs: [String] }

    /// `blob`: the bytes of a syncPdf, which come through LocalServer (BlobStore.swift).
    init?(type: String, data: Data, blob: Data? = nil) {
        let decoder = JSONDecoder()
        do {
            switch type {
            case "syncHello":
                self = .hello
            case "syncDocs":
                self = .docs(try decoder.decode(Docs.self, from: data).docs)
            case "syncPdf":
                guard let blob else { return nil }
                self = .pdf(sha: try decoder.decode(Pdf.self, from: data).sha, data: blob)
            case "syncTombstones":
                self = .tombstones(try decoder.decode(Tombstones.self, from: data).tombstones)
            case "syncProfiles":
                let profiles = try decoder.decode(Profiles.self, from: data)
                self = .profiles(json: profiles.json, base: profiles.base)
            case "syncWant":
                self = .want(try decoder.decode(Want.self, from: data).pdfs)
            default:
                return nil
            }
        } catch {
            return nil
        }
    }
}

/// The parts of a document record this side reads; the rest passes through untouched.
private struct DocHeader: Decodable, Sendable {
    let id: String
    let updatedAt: Double
    let pdf: String
}

private struct CloudDoc: Sendable {
    let updatedAt: Double
    let pdf: String
    let json: String
}

private struct PageDoc: Sendable {
    let header: DocHeader
    let json: String
}

/// A file to write on the sync queue.
private struct FileJob: Sendable {
    let key: String
    let data: Data
}

/// A file read on the sync queue: its contents, then any conflicting copies.
private struct FileRead: Sendable {
    let key: String
    let contents: [Data]
}

/// A file under Sync/ as the metadata query last reported it.
private struct CloudItem: Sendable {
    /// Downloaded, possibly not in its newest version yet.
    let local: Bool
    /// The newest version is here.
    let current: Bool
    let uploading: Bool
    let conflicted: Bool
    let changed: Date
}

/// Ids and hashes become file names, so only these shapes are accepted (UUIDs and lowercase SHA-256 hex).
private enum SyncName {
    static func isID(_ value: String) -> Bool {
        (1...64).contains(value.utf8.count) && value.utf8.allSatisfy { (48...57).contains($0) || (65...90).contains($0) || (97...122).contains($0) || $0 == 45 }
    }

    static func isHash(_ value: String) -> Bool {
        value.utf8.count == 64 && value.utf8.allSatisfy { (48...57).contains($0) || (97...102).contains($0) }
    }
}

/// Picks the newest of several copies of a record by updatedAt (documents) or deletedAt (tombstones).
private enum Newest {
    private struct Stamp: Decodable {
        let updatedAt: Double?
        let deletedAt: Double?
    }

    static func index(_ versions: [Data]) -> Int {
        var best = 0
        var newest = -Double.infinity
        for (index, data) in versions.enumerated() {
            guard let stamp = try? JSONDecoder().decode(Stamp.self, from: data) else { continue }
            let at = stamp.updatedAt ?? stamp.deletedAt ?? -Double.infinity
            if at > newest {
                newest = at
                best = index
            }
        }
        return best
    }
}

@MainActor
@Observable
final class CloudSync {
    nonisolated static let enabledKey = "icloudSync"

    private(set) var status: CloudStatus
    /// On unless turned off in Settings.
    private(set) var enabled: Bool
    /// Why sync is unavailable, for Settings.
    private(set) var unavailableReason: String? = nil

    @ObservationIgnored private weak var web: WebController?
    private let queue = DispatchQueue(label: "com.blakew316.suitup.icloud", qos: .utility)
    @ObservationIgnored private var files: CloudFiles?
    @ObservationIgnored private var query: NSMetadataQuery?
    @ObservationIgnored private var queryObservers: [any NSObjectProtocol] = []
    @ObservationIgnored private var identityObserver: (any NSObjectProtocol)?
    /// Bumped whenever sync stops; work started before is dropped.
    @ObservationIgnored private var generation = 0
    /// Sync work runs one step at a time, in order.
    @ObservationIgnored private var tail: Task<Void, Never>?
    @ObservationIgnored private var scanQueued = false
    /// The metadata query's first results have been read.
    @ObservationIgnored private var ready = false
    /// The page said syncHello since it last loaded.
    @ObservationIgnored private var webReady = false
    /// The page has had everything iCloud holds since its hello.
    @ObservationIgnored private var sentFull = false
    @ObservationIgnored private var items: [String: CloudItem] = [:]
    /// Change date of each file when it was last read, by key.
    @ObservationIgnored private var readDates: [String: Date] = [:]
    @ObservationIgnored private var docs: [String: CloudDoc] = [:]
    @ObservationIgnored private var tombs: [String: Double] = [:]
    /// The profiles file as the page last had it: fingerprint, then its text (and conflicting copies when there were any).
    @ObservationIgnored private var profiles: (base: String, versions: [String])?
    @ObservationIgnored private var requested: Set<String> = []
    /// Records from the page waiting for iCloud's own copy (or tombstone) of the same document to download.
    @ObservationIgnored private var held: [String: PageDoc] = [:]
    /// PDFs the page asked for that are not readable here yet.
    @ObservationIgnored private var wanted: Set<String> = []
    /// PDFs written from here that the metadata query may not list yet.
    @ObservationIgnored private var written: Set<String> = []
    /// PDFs already asked of the page.
    @ObservationIgnored private var asked: Set<String> = []
    /// PDFs whose last document went away; deleted once nothing uses them.
    @ObservationIgnored private var garbage: Set<String> = []
    @ObservationIgnored private var busy = 0

    init() {
        // Off in the self-test, which must not read or write iCloud.
        let on = !SelfTest.isOn && (UserDefaults.standard.object(forKey: Self.enabledKey) as? Bool ?? true)
        enabled = on
        status = on ? .syncing : .off
    }

    /// Starts syncing with the page in `web`. Call once.
    func connect(_ web: WebController) {
        self.web = web
        identityObserver = NotificationCenter.default.addObserver(forName: .NSUbiquityIdentityDidChange, object: nil, queue: .main) { [weak self] _ in
            MainActor.assumeIsolated {
                guard let self else { return }
                self.start()
            }
        }
        start()
    }

    func setEnabled(_ on: Bool) {
        guard on != enabled else { return }
        enabled = on
        UserDefaults.standard.set(on, forKey: Self.enabledKey)
        start()
    }

    /// Back in the foreground: pick up what changed meanwhile.
    func resume() {
        requestScan()
    }

    func receive(_ message: SyncMessage) {
        if case .hello = message {
            webReady = true
            sentFull = false
            asked = []
            enqueue { await self.sendFull() }
            return
        }
        guard files != nil, sentFull else { return }
        switch message {
        case .hello:
            break
        case .docs(let records):
            enqueue { await self.place(records.compactMap(Self.pageDoc)) }
        case .pdf(let sha, let data):
            enqueue { await self.storePDF(data, sha: sha) }
        case .tombstones(let list):
            enqueue { await self.storeTombstones(list) }
        case .profiles(let json, let base):
            enqueue { await self.storeProfiles(json, base: base) }
        case .want(let pdfs):
            wanted.formUnion(pdfs.filter(SyncName.isHash))
            enqueue { await self.deliverWanted() }
        }
    }

    // MARK: Start and stop

    private func start() {
        stop()
        guard enabled else {
            status = .off
            return
        }
        status = .syncing
        let generation = self.generation
        Task { [weak self] in
            guard let self else { return }
            let opened = await self.io { CloudFiles.open() }
            guard self.generation == generation else { return }
            guard let opened else {
                self.status = .unavailable
                self.unavailableReason = Self.missingReason
                return
            }
            self.files = opened
            self.startQuery()
        }
    }

    private static var missingReason: String {
        // Release builds record whether they were signed with iCloud (SUITUP_ICLOUD in scripts/build.sh).
        if Bundle.main.object(forInfoDictionaryKey: "SuitUpICloud") as? String == "NO" { return "This build has no iCloud access." }
        #if os(macOS)
        if !CloudFiles.signedForICloud { return "This build has no iCloud access." }
        #endif
        return "Sign in to iCloud and turn on iCloud Drive."
    }

    private func stop() {
        generation += 1
        if sentFull { web?.call("syncStop") }
        query?.stop()
        query = nil
        for observer in queryObservers { NotificationCenter.default.removeObserver(observer) }
        queryObservers = []
        files = nil
        ready = false
        sentFull = false
        scanQueued = false
        items = [:]
        readDates = [:]
        docs = [:]
        tombs = [:]
        profiles = nil
        requested = []
        held = [:]
        wanted = []
        written = []
        asked = []
        garbage = []
        busy = 0
        unavailableReason = nil
    }

    private func startQuery() {
        let query = NSMetadataQuery()
        query.searchScopes = [NSMetadataQueryUbiquitousDataScope]
        query.predicate = NSPredicate(format: "%K LIKE %@", NSMetadataItemFSNameKey, "*")
        query.operationQueue = .main
        let changed: @Sendable (Notification) -> Void = { [weak self] _ in
            MainActor.assumeIsolated {
                guard let self else { return }
                self.queryChanged()
            }
        }
        let center = NotificationCenter.default
        queryObservers = [
            center.addObserver(forName: .NSMetadataQueryDidFinishGathering, object: query, queue: .main, using: changed),
            center.addObserver(forName: .NSMetadataQueryDidUpdate, object: query, queue: .main, using: changed),
        ]
        self.query = query
        if !query.start() { log.error("metadata query did not start") }
    }

    private func queryChanged() {
        guard let query else { return }
        query.disableUpdates()
        var next: [String: CloudItem] = [:]
        for case let item as NSMetadataItem in query.results {
            guard let url = item.value(forAttribute: NSMetadataItemURLKey) as? URL, let key = CloudFiles.key(for: url) else { continue }
            let downloading = item.value(forAttribute: NSMetadataUbiquitousItemDownloadingStatusKey) as? String
            let current = downloading == nil || downloading == NSMetadataUbiquitousItemDownloadingStatusCurrent
            next[key] = CloudItem(
                local: current || downloading == NSMetadataUbiquitousItemDownloadingStatusDownloaded,
                current: current,
                uploading: !(item.value(forAttribute: NSMetadataUbiquitousItemIsUploadedKey) as? Bool ?? true),
                conflicted: item.value(forAttribute: NSMetadataUbiquitousItemHasUnresolvedConflictsKey) as? Bool ?? false,
                changed: item.value(forAttribute: NSMetadataItemFSContentChangeDateKey) as? Date ?? .distantPast
            )
        }
        query.enableUpdates()
        items = next
        requestScan()
        updateStatus()
    }

    // MARK: Running work in order

    private func enqueue(_ work: @escaping @Sendable @MainActor () async -> Void) {
        let previous = tail
        let generation = self.generation
        tail = Task { [weak self] in
            await previous?.value
            guard let self, self.generation == generation else { return }
            await work()
            self.updateStatus()
        }
    }

    /// Runs blocking file work on the sync queue.
    private func io<T: Sendable>(_ work: @escaping @Sendable () -> T) async -> T {
        await withCheckedContinuation { continuation in
            queue.async { continuation.resume(returning: work()) }
        }
    }

    private func requestScan() {
        guard files != nil, !scanQueued else { return }
        scanQueued = true
        enqueue {
            self.scanQueued = false
            await self.scan()
        }
    }

    // MARK: Changes in iCloud

    /// Reads what changed in iCloud, settles conflicts, and passes changes to the page.
    private func scan() async {
        guard let files else { return }
        let generation = self.generation

        // Listed now: the query speaks for these PDFs from here on, and they are asked for again if they go.
        written = written.filter { items[CloudFiles.pdfKey($0)] == nil }
        asked = asked.filter { items[CloudFiles.pdfKey($0)] == nil }

        // Ask iCloud for every file not here in its newest version.
        requested = requested.filter { items[$0]?.current == false }
        let fetch = Array(items.filter { !$0.value.current && !requested.contains($0.key) }.keys)
        requested.formUnion(fetch)
        if !fetch.isEmpty { await io { for key in fetch { files.startDownloading(key) } } }

        // Conflicting copies of a record: the newest wins. Pages and profiles are handled below.
        let conflicts = Array(items.filter { $0.value.conflicted && $0.value.local && $0.key != CloudFiles.profilesKey }.keys)
        if !conflicts.isEmpty {
            await io {
                for key in conflicts {
                    do {
                        _ = try files.resolveConflict(key) { key.hasPrefix("pdf/") ? 0 : Newest.index($0) }
                    } catch {
                        log.error("conflict \(key, privacy: .public): \(error.localizedDescription, privacy: .public)")
                    }
                }
            }
            for key in conflicts { readDates[key] = nil }
        }

        // Read records and the profiles file that changed since last read (or whose copies conflict).
        let reads = items.filter { key, item in
            guard item.local else { return false }
            if key == CloudFiles.profilesKey { return item.conflicted || readDates[key] != item.changed }
            return (key.hasPrefix("docs/") || key.hasPrefix("tombstones/")) && readDates[key] != item.changed
        }
        let readKeys = Array(reads.keys)
        let profilesConflicted = reads[CloudFiles.profilesKey]?.conflicted == true
        let results = await io { () -> [FileRead] in
            readKeys.map { key -> FileRead in
                if key == CloudFiles.profilesKey, profilesConflicted {
                    // Every copy goes to the page, which merges them; the current text stays as the file meanwhile.
                    if let all = try? files.resolveConflict(key, choose: { _ in 0 }) { return FileRead(key: key, contents: all) }
                }
                return FileRead(key: key, contents: (try? files.read(key)).map { [$0] } ?? [])
            }
        }
        guard generation == self.generation else { return }

        var changedDocs: [String] = []
        var changedTombs: [CloudTombstone] = []
        var sendProfiles = false
        let decoder = JSONDecoder()
        for read in results {
            let key = read.key
            let contents = read.contents
            guard let data = contents.first else { continue }
            readDates[key] = reads[key]?.changed
            if key.hasPrefix("docs/") {
                guard let header = try? decoder.decode(DocHeader.self, from: data),
                      CloudFiles.docKey(header.id) == key, SyncName.isHash(header.pdf)
                else { continue }
                let cached = docs[header.id]
                if let cached, cached.updatedAt >= header.updatedAt { continue }
                if let cached, cached.pdf != header.pdf { garbage.insert(cached.pdf) }
                let json = String(decoding: data, as: UTF8.self)
                docs[header.id] = CloudDoc(updatedAt: header.updatedAt, pdf: header.pdf, json: json)
                changedDocs.append(json)
            } else if key.hasPrefix("tombstones/") {
                guard let tombstone = try? decoder.decode(CloudTombstone.self, from: data), CloudFiles.tombstoneKey(tombstone.id) == key else { continue }
                if let known = tombs[tombstone.id], known >= tombstone.deletedAt { continue }
                tombs[tombstone.id] = tombstone.deletedAt
                changedTombs.append(tombstone)
            } else {
                let base = CloudFiles.fingerprint(data)
                let versions = contents.map { String(decoding: $0, as: UTF8.self) }
                if profiles?.base != base || versions.count > 1 {
                    profiles = (base, versions)
                    sendProfiles = true
                }
            }
        }

        if ready, webReady, sentFull, !changedDocs.isEmpty || !changedTombs.isEmpty || sendProfiles {
            web?.call("syncApply", [payload(docs: changedDocs, tombstones: changedTombs, profiles: sendProfiles ? profiles : nil)])
            if sendProfiles { trimProfiles() }
        }

        await removeCovered()
        // Records the page sent while iCloud's copy was still downloading.
        let released = held.values.filter { !blocked($0.header.id) }
        for entry in released { held[entry.header.id] = nil }
        if !released.isEmpty { await place(released) }
        await deliverWanted()
        await askForMissingPDFs()
        await collectGarbage()

        if !ready {
            ready = true
            await sendFull()
        }
    }

    /// Everything iCloud holds, once the page is listening and the first scan is done.
    private func sendFull() async {
        guard files != nil, ready, webReady, !sentFull else { return }
        let pending = Set(items.filter { !$0.value.current }.keys.compactMap(CloudFiles.id(in:)))
        if items[CloudFiles.profilesKey] == nil { profiles = ("", []) }
        // A profiles file that is still downloading is left out: the page then writes none until it arrives.
        web?.call("syncApply", [payload(
            full: true,
            docs: docs.values.map(\.json),
            tombstones: tombs.map { CloudTombstone(id: $0.key, deletedAt: $0.value) },
            pending: Array(pending),
            profiles: profiles
        )])
        sentFull = true
        trimProfiles()
    }

    /// Conflicting copies go to the page once; the file itself already holds the current text.
    private func trimProfiles() {
        if let current = profiles, current.versions.count > 1 { profiles = (current.base, Array(current.versions.prefix(1))) }
    }

    // MARK: Changes from the page

    nonisolated private static func pageDoc(_ json: String) -> PageDoc? {
        guard let header = try? JSONDecoder().decode(DocHeader.self, from: Data(json.utf8)),
              SyncName.isID(header.id), SyncName.isHash(header.pdf)
        else { return nil }
        return PageDoc(header: header, json: json)
    }

    /// iCloud's copy or tombstone of this document is still downloading, so it cannot be compared yet.
    private func blocked(_ id: String) -> Bool {
        [CloudFiles.docKey(id), CloudFiles.tombstoneKey(id)].contains { items[$0]?.current == false }
    }

    /// Stores records from the page that are newer than iCloud's copy and not deleted, then asks for missing PDFs.
    private func place(_ entries: [PageDoc]) async {
        guard let files else { return }
        let generation = self.generation
        var latest: [String: PageDoc] = [:]
        var newer: [String] = []
        var deleted: [CloudTombstone] = []
        for entry in entries {
            let id = entry.header.id
            if blocked(id) {
                if let have = held[id], have.header.updatedAt >= entry.header.updatedAt { continue }
                held[id] = entry
                continue
            }
            if let deletedAt = tombs[id], deletedAt >= entry.header.updatedAt {
                deleted.append(CloudTombstone(id: id, deletedAt: deletedAt))
                continue
            }
            if let cached = docs[id], cached.updatedAt >= entry.header.updatedAt {
                if cached.updatedAt > entry.header.updatedAt { newer.append(cached.json) }
                continue
            }
            if let have = latest[id], have.header.updatedAt >= entry.header.updatedAt { continue }
            latest[id] = entry
        }
        let writes = Array(latest.values)
        // The page's copy lost: tell it what won.
        if !newer.isEmpty || !deleted.isEmpty { web?.call("syncApply", [payload(docs: newer, tombstones: deleted)]) }
        guard !writes.isEmpty else { return }

        busy += 1
        let jobs = writes.map { FileJob(key: CloudFiles.docKey($0.header.id), data: Data($0.json.utf8)) }
        let saved = await io { () -> [Bool] in
            jobs.map { job -> Bool in
                do {
                    try files.write(job.data, to: job.key)
                    return true
                } catch {
                    log.error("write \(job.key, privacy: .public): \(error.localizedDescription, privacy: .public)")
                    return false
                }
            }
        }
        busy -= 1
        guard generation == self.generation else { return }
        for (entry, ok) in zip(writes, saved) where ok {
            if let old = docs[entry.header.id], old.pdf != entry.header.pdf { garbage.insert(old.pdf) }
            docs[entry.header.id] = CloudDoc(updatedAt: entry.header.updatedAt, pdf: entry.header.pdf, json: entry.json)
        }

        // The page sends a PDF only when iCloud lacks it.
        let candidates = Set(writes.map(\.header.pdf)).filter { items[CloudFiles.pdfKey($0)] == nil && !written.contains($0) }
        guard !candidates.isEmpty else { return }
        let missing = await io { candidates.filter { !files.exists(CloudFiles.pdfKey($0)) } }
        guard generation == self.generation, !missing.isEmpty else { return }
        asked.formUnion(missing)
        web?.call("syncNeed", [json(["pdfs": Array(missing)])])
    }

    private func storePDF(_ data: Data, sha: String) async {
        guard let files, SyncName.isHash(sha) else { return }
        let generation = self.generation
        busy += 1
        let ok = await io { () -> Bool in
            guard CloudFiles.fingerprint(data) == sha else { return false }
            do {
                try files.write(data, to: CloudFiles.pdfKey(sha))
                return true
            } catch {
                log.error("write pdf: \(error.localizedDescription, privacy: .public)")
                return false
            }
        }
        busy -= 1
        guard ok, generation == self.generation else { return }
        written.insert(sha)
        garbage.remove(sha)
    }

    private func storeTombstones(_ list: [CloudTombstone]) async {
        guard let files else { return }
        let generation = self.generation
        var latest: [String: CloudTombstone] = [:]
        for tombstone in list where SyncName.isID(tombstone.id) && tombstone.deletedAt > (tombs[tombstone.id] ?? -Double.infinity) {
            if let have = latest[tombstone.id], have.deletedAt >= tombstone.deletedAt { continue }
            latest[tombstone.id] = tombstone
        }
        let encoder = JSONEncoder()
        var stones: [CloudTombstone] = []
        var jobs: [FileJob] = []
        for tombstone in latest.values {
            guard let data = try? encoder.encode(tombstone) else { continue }
            stones.append(tombstone)
            jobs.append(FileJob(key: CloudFiles.tombstoneKey(tombstone.id), data: data))
        }
        guard !jobs.isEmpty else { return }
        busy += 1
        let pending = jobs
        let saved = await io { () -> [Bool] in pending.map { (try? files.write($0.data, to: $0.key)) != nil } }
        busy -= 1
        guard generation == self.generation else { return }
        for (tombstone, ok) in zip(stones, saved) where ok {
            tombs[tombstone.id] = max(tombs[tombstone.id] ?? -Double.infinity, tombstone.deletedAt)
        }
        await removeCovered()
        await collectGarbage()
    }

    private func storeProfiles(_ text: String, base: String) async {
        guard let files else { return }
        let generation = self.generation
        // Still downloading: the page writes again once it has merged the newest version.
        if let item = items[CloudFiles.profilesKey], !item.current { return }
        busy += 1
        let current = await io { try? files.read(CloudFiles.profilesKey) }
        busy -= 1
        guard generation == self.generation else { return }
        let currentBase = current.map(CloudFiles.fingerprint) ?? ""
        guard currentBase == base else {
            // Changed since the page merged it: hand over the current file; the page merges and writes again.
            if let current {
                profiles = (currentBase, [String(decoding: current, as: UTF8.self)])
                web?.call("syncApply", [payload(profiles: profiles)])
            }
            return
        }
        let data = Data(text.utf8)
        guard data != current else { return }
        busy += 1
        let ok = await io { (try? files.write(data, to: CloudFiles.profilesKey)) != nil }
        busy -= 1
        guard ok, generation == self.generation else { return }
        profiles = (CloudFiles.fingerprint(data), [text])
        // The page's next write must name this version.
        web?.call("syncApply", [payload(profiles: profiles)])
    }

    /// Sends the PDFs the page asked for that are readable here; the rest go once they download.
    private func deliverWanted() async {
        guard let files else { return }
        let generation = self.generation
        let readable = wanted.filter { written.contains($0) || items[CloudFiles.pdfKey($0)]?.local == true }
        for sha in readable {
            let data = await io { () -> Data? in
                guard let bytes = try? files.read(CloudFiles.pdfKey(sha)), CloudFiles.fingerprint(bytes) == sha else { return nil }
                return bytes
            }
            guard generation == self.generation else { return }
            guard let data else { continue }
            wanted.remove(sha)
            // The bytes go through LocalServer; the page gets syncPdf(sha, token).
            web?.call("syncPdf", [sha], blob: data)
        }
    }

    // MARK: Housekeeping

    /// Deletes document records that a tombstone at least as new covers.
    private func removeCovered() async {
        guard let files else { return }
        let covered = docs.filter { (tombs[$0.key] ?? -Double.infinity) >= $0.value.updatedAt }
        guard !covered.isEmpty else { return }
        for (id, doc) in covered {
            docs[id] = nil
            garbage.insert(doc.pdf)
        }
        let keys = covered.keys.map(CloudFiles.docKey)
        busy += 1
        await io { for key in keys { _ = try? files.delete(key) } }
        busy -= 1
    }

    /// A document iCloud lists whose PDF is missing (another device removed it while this one still used it):
    /// the page uploads it again if it has it.
    private func askForMissingPDFs() async {
        guard let files, ready, webReady, sentFull else { return }
        let candidates = Set(docs.values.map(\.pdf)).filter { items[CloudFiles.pdfKey($0)] == nil && !written.contains($0) && !asked.contains($0) }
        guard !candidates.isEmpty else { return }
        let generation = self.generation
        let missing = await io { candidates.filter { !files.exists(CloudFiles.pdfKey($0)) } }
        guard generation == self.generation, !missing.isEmpty else { return }
        asked.formUnion(missing)
        web?.call("syncNeed", [json(["pdfs": Array(missing)])])
    }

    /// Deletes PDFs no document uses any more, but only once every document record in iCloud has been read here.
    private func collectGarbage() async {
        guard let files, !garbage.isEmpty else { return }
        let complete = items.allSatisfy { key, item in !key.hasPrefix("docs/") || (item.current && readDates[key] == item.changed) }
        guard complete else { return }
        let used = Set(docs.values.map(\.pdf)).union(held.values.map(\.header.pdf)).union(wanted)
        let unused = garbage.subtracting(used)
        garbage = garbage.intersection(used)
        let keys = unused.filter { items[CloudFiles.pdfKey($0)] != nil || written.contains($0) }.map(CloudFiles.pdfKey)
        written.subtract(unused)
        guard !keys.isEmpty else { return }
        busy += 1
        await io { for key in keys { _ = try? files.delete(key) } }
        busy -= 1
    }

    private func updateStatus() {
        guard enabled else {
            status = .off
            return
        }
        guard files != nil else {
            if status != .unavailable { status = .syncing }
            return
        }
        let moving = !ready || busy > 0 || !held.isEmpty
            || wanted.contains { items[CloudFiles.pdfKey($0)] != nil }
            || items.values.contains { !$0.current || $0.uploading }
        status = moving ? .syncing : .synced
    }

    // MARK: Encoding

    private func payload(
        full: Bool = false,
        docs: [String] = [],
        tombstones: [CloudTombstone] = [],
        pending: [String] = [],
        profiles: (base: String, versions: [String])? = nil
    ) -> String {
        var object: [String: Any] = [
            "docs": docs,
            "tombstones": tombstones.map { ["id": $0.id, "deletedAt": $0.deletedAt] as [String: Any] },
        ]
        if full {
            object["full"] = true
            object["pending"] = pending
        }
        if let profiles { object["profiles"] = ["base": profiles.base, "versions": profiles.versions] as [String: Any] }
        return json(object)
    }

    private func json(_ object: Any) -> String {
        guard JSONSerialization.isValidJSONObject(object), let data = try? JSONSerialization.data(withJSONObject: object) else { return "{}" }
        return String(decoding: data, as: UTF8.self)
    }
}
