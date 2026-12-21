// Messages the web app posts on the "suitup" handler (src/native/bridge.ts and useNative.ts).
import Foundation

struct DocSummary: Decodable, Identifiable, Equatable, Sendable {
    let id: String
    let name: String
    let title: String
    let pages: Int
    /// Milliseconds since 1970, as JavaScript gives it.
    let updatedAt: Double
    let filled: Int
    /// A signature is placed and none of the person's blanks is left (librarySummary in src/native/useNative.ts).
    let signed: Bool
    /// The person's blanks still empty; nil until the editor has counted them.
    let left: Int?
    /// JPEG data URL of the first page.
    let thumb: String?

    var updated: Date { Date(timeIntervalSince1970: updatedAt / 1000) }
}

/// A signature or initials: a trimmed transparent PNG as a data URL, and its width / height.
struct Ink: Codable, Equatable, Sendable {
    var src: String
    var aspect: Double
}

/// Mirrors Profile in src/engine/profile.ts: every saved detail is text, kept by its key, so details the web
/// adds later come through without a change here. DetailCatalog (Views/DetailsScreen.swift) lists the ones
/// the Details form shows, by section.
struct Profile: Codable, Equatable, Sendable {
    private var values: [String: String] = [:]

    init() {}

    subscript(key: String) -> String {
        get { values[key] ?? "" }
        set { values[key] = newValue }
    }

    var fullName: String {
        get { self["fullName"] }
        set { self["fullName"] = newValue }
    }
    var company: String {
        get { self["company"] }
        set { self["company"] = newValue }
    }
    var title: String {
        get { self["title"] }
        set { self["title"] = newValue }
    }
    var email: String {
        get { self["email"] }
        set { self["email"] = newValue }
    }
    var phone: String {
        get { self["phone"] }
        set { self["phone"] = newValue }
    }
    var street: String {
        get { self["street"] }
        set { self["street"] = newValue }
    }
    var city: String {
        get { self["city"] }
        set { self["city"] = newValue }
    }
    var state: String {
        get { self["state"] }
        set { self["state"] = newValue }
    }
    var zip: String {
        get { self["zip"] }
        set { self["zip"] = newValue }
    }
    /// "long", "us" or "iso".
    var dateFormat: String {
        get { values["dateFormat"] ?? "long" }
        set { values["dateFormat"] = newValue }
    }

    var isEmpty: Bool {
        values.allSatisfy { $0.key == "dateFormat" || $0.value.trimmingCharacters(in: .whitespaces).isEmpty }
    }

    private struct Key: CodingKey {
        let stringValue: String
        var intValue: Int? { nil }

        init(stringValue: String) {
            self.stringValue = stringValue
        }

        init?(intValue: Int) {
            return nil
        }
    }

    init(from decoder: any Decoder) throws {
        let container = try decoder.container(keyedBy: Key.self)
        for key in container.allKeys {
            if let value = try? container.decode(String.self, forKey: key) {
                values[key.stringValue] = value
            }
        }
    }

    func encode(to encoder: any Encoder) throws {
        var container = encoder.container(keyedBy: Key.self)
        for (key, value) in values {
            try container.encode(value, forKey: Key(stringValue: key))
        }
    }
}

struct SavedState: Decodable, Sendable {
    var profile: Profile
    var signature: Ink?
    var initials: Ink?
    /// Highest native profile edit the page has applied.
    var seq: Int
}

struct AppStatus: Decodable, Equatable, Sendable {
    /// A document is open in the editor.
    var open: Bool
    /// A page dialog (Batch, Verify a copy) is up over the library, so the web view must not be covered.
    var modal: Bool?
    /// Links sent for signature that the page lists (src/sign/SentList.tsx); Documents shows Sent when there are any.
    var sent: Int?
    var busy: Bool
    var error: String?
    /// A protected PDF is waiting for its password.
    var ask: PasswordAsk?
}

extension AppStatus {
    var showsPageDialog: Bool { !open && modal == true }
}

struct PasswordAsk: Decodable, Equatable, Sendable {
    var name: String
    /// The last password was wrong.
    var retry: Bool
}

struct DocStatus: Decodable, Equatable, Sendable {
    var id: String
    var title: String
    var left: Int
    /// Of `left`, the person's signatures and initials; nil from a page older than the Sign button.
    var unsigned: Int?
    var total: Int
    /// Blanks Auto-fill would fill now.
    var ready: Int
    /// Auto-fill will need a signature before it can run.
    var needsSignature: Bool
    var canUndo: Bool
    var canRedo: Bool
    var tool: String?
    var saving: Bool
    var sealed: Bool
    /// Step by step is up in the page; the document screen puts its bars away meanwhile.
    var guide: Bool?
}

enum BridgeMessage: Sendable {
    case ready
    case app(AppStatus)
    case doc(DocStatus?)
    case library([DocSummary])
    case saved(SavedState)
    case share(name: String, data: Data)
    /// A "Send for signature" link to hand to the share sheet.
    case shareLink(url: URL, title: String)
    case print(Data)
    case haptic(String)
    case toast(String)
    /// What an opening document is doing ("Reading scan… 2/3"); nil once the open ends.
    case progress(String?)
    /// iCloud sync (CloudSync.swift).
    case sync(SyncMessage)
    /// Documents and templates for Handoff, Siri and Shortcuts (Shortcuts.swift), once the library has loaded.
    case shortcuts(ShortcutLists)
    /// A scanned page's picture to read with Apple's text recognition (TextReader.swift); answered with ocrDone.
    case ocr(id: String, line: Bool, data: Data)

    private struct Head: Decodable { let type: String }
    private struct Library: Decodable { let docs: [DocSummary] }
    private struct Doc: Decodable { let doc: DocStatus? }
    private struct File: Decodable { let name: String? }
    private struct Text: Decodable { let text: String }
    private struct Style: Decodable { let style: String }
    private struct Progress: Decodable { let text: String? }
    private struct Link: Decodable { let url: String; let title: String? }
    private struct Read: Decodable { let id: String; let mode: String? }

    /// Types whose PDF bytes come through LocalServer after the message (postBytes in src/native/bridge.ts).
    static let uploadTypes: Set<String> = ["share", "print", "syncPdf", "ocr"]

    /// Parses a WKScriptMessage body. Returns nil for anything malformed or unknown.
    init?(body: Any) {
        guard JSONSerialization.isValidJSONObject(body),
              let data = try? JSONSerialization.data(withJSONObject: body)
        else { return nil }
        self.init(data: data, blob: nil)
    }

    /// Parses a message from its JSON and, for the upload types, the bytes that came with it; nil without them.
    init?(data: Data, blob: Data?) {
        guard let head = try? JSONDecoder().decode(Head.self, from: data) else { return nil }
        let decoder = JSONDecoder()
        do {
            switch head.type {
            case "ready":
                self = .ready
            case "app":
                self = .app(try decoder.decode(AppStatus.self, from: data))
            case "doc":
                self = .doc(try decoder.decode(Doc.self, from: data).doc)
            case "library":
                self = .library(try decoder.decode(Library.self, from: data).docs)
            case "saved":
                self = .saved(try decoder.decode(SavedState.self, from: data))
            case "share":
                guard let blob else { return nil }
                let file = try decoder.decode(File.self, from: data)
                self = .share(name: file.name ?? "Document.pdf", data: blob)
            case "shareLink":
                let link = try decoder.decode(Link.self, from: data)
                guard let url = URL(string: link.url), url.scheme == "https" else { return nil }
                self = .shareLink(url: url, title: link.title ?? "")
            case "print":
                guard let blob else { return nil }
                self = .print(blob)
            case "ocr":
                guard let blob else { return nil }
                let read = try decoder.decode(Read.self, from: data)
                self = .ocr(id: read.id, line: read.mode == "line", data: blob)
            case "haptic":
                self = .haptic(try decoder.decode(Style.self, from: data).style)
            case "toast":
                self = .toast(try decoder.decode(Text.self, from: data).text)
            case "progress":
                self = .progress(try decoder.decode(Progress.self, from: data).text)
            case "shortcuts":
                self = .shortcuts(try decoder.decode(ShortcutLists.self, from: data))
            case let type where type.hasPrefix("sync"):
                guard let message = SyncMessage(type: type, data: data, blob: blob) else { return nil }
                self = .sync(message)
            default:
                return nil
            }
        } catch {
            return nil
        }
    }
}
