// What the Home Screen widget (SuitUpWidget) shows: the newest document with blanks left, kept where the widget can
// read it, in the app group. Builds without the widget (project.yml) have no app group; the write is then harmless.
import Foundation
import WidgetKit

enum WidgetShelf {
    static let group = "group.com.blakew316.suitup"

    /// The document to continue, as SuitUpWidget reads it.
    struct Next: Codable, Equatable {
        let id: String
        let title: String
        let left: Int
    }

    /// Keeps the widget's document in step with the library; reloads the widget only when it changed.
    @MainActor static func update(_ docs: [DocSummary]) {
        guard let store = UserDefaults(suiteName: group) else { return }
        let next = docs.first { !$0.signed && ($0.left ?? 0) > 0 }.map { Next(id: $0.id, title: $0.title, left: $0.left ?? 0) }
        guard let data = try? JSONEncoder().encode(next), store.data(forKey: "next") != data else { return }
        store.set(data, forKey: "next")
        WidgetCenter.shared.reloadAllTimelines()
    }
}
