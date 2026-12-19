// The lists the page posts under "shortcuts" (src/native/shortcuts.ts) once its library has loaded and on every
// change: every saved document, and one template per document and its "Fill again" copies.
// AppModel reads them to know the library has loaded and what is in it (Handoff, Open Document), and keeps them in
// UserDefaults so Siri and Shortcuts can list them while the page is not running (Intents.swift).
// Intents hand their requests to IntentInbox, which holds them until AppModel is listening.
import Foundation

struct ShortcutTemplate: Codable, Equatable, Sendable {
    /// The name a document and its copies share, case folded; the page resolves it to the newest copy.
    let id: String
    let name: String
}

struct ShortcutDoc: Codable, Equatable, Sendable {
    let id: String
    let name: String
    /// Milliseconds since 1970, as JavaScript gives it.
    let updatedAt: Double

    var updated: Date { Date(timeIntervalSince1970: updatedAt / 1000) }
}

struct ShortcutLists: Codable, Equatable, Sendable {
    var templates: [ShortcutTemplate] = []
    var docs: [ShortcutDoc] = []
}

/// The lists in UserDefaults. Safe from any thread: entity queries run off the main actor.
enum ShortcutStore {
    private static let key = "shortcutLists"

    static func load() -> ShortcutLists {
        guard let data = UserDefaults.standard.data(forKey: key),
              let lists = try? JSONDecoder().decode(ShortcutLists.self, from: data)
        else { return ShortcutLists() }
        return lists
    }

    /// Stores the lists. Returns false when nothing changed.
    @discardableResult
    static func save(_ lists: ShortcutLists) -> Bool {
        guard lists != load(), let data = try? JSONEncoder().encode(lists) else { return false }
        UserDefaults.standard.set(data, forKey: key)
        return true
    }
}

/// What a Siri or Shortcuts intent asks the app to do.
enum ShortcutRequest: Equatable, Sendable {
    /// A new copy from a template; keepDetails keeps the signer's own details ("Fill again › Keep my details").
    case fillTemplate(id: String, keepDetails: Bool)
    case openDocument(id: String)
    /// The document camera (iPhone, iPad).
    case scan
}

/// Hands intent requests to AppModel. A request made before AppModel connects (it should not happen, the app
/// starts first) waits here. AppModel itself waits for the page where it needs to.
@MainActor
final class IntentInbox {
    static let shared = IntentInbox()

    private var handler: ((ShortcutRequest) -> Void)?
    private var waiting: [ShortcutRequest] = []

    func send(_ request: ShortcutRequest) {
        if let handler {
            handler(request)
        } else {
            waiting.append(request)
        }
    }

    func connect(_ handler: @escaping (ShortcutRequest) -> Void) {
        self.handler = handler
        let waiting = self.waiting
        self.waiting.removeAll()
        for request in waiting { handler(request) }
    }
}
