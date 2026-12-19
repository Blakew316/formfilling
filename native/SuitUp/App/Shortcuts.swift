// The lists the page posts under "shortcuts" (src/native/shortcuts.ts) once its library has loaded and on every
// change: every saved document, and one template per document and its "Fill again" copies.
// AppModel reads them to know the library has loaded and what is in it (Handoff, Open Document).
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
