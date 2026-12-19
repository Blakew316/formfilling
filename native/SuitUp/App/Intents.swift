// Siri and Shortcuts: Fill Template, Open Document and, on iPhone and iPad, Scan Form. Each opens the app and goes
// through AppModel and the bridge (IntentInbox → AppModel.route), the same path as tapping in the app. On a cold
// launch the request waits for the page: the bridge queues calls until it reports ready, and Open Document waits
// for the page to list its library.
//
// Templates and documents come from the page's "shortcuts" lists, kept in UserDefaults (ShortcutStore).
import AppIntents
import Foundation

// MARK: Entities

/// A saved form to fill again as a new copy; one per document and its "Fill again" copies.
struct FormTemplateEntity: AppEntity {
    static var typeDisplayRepresentation: TypeDisplayRepresentation { "Template" }
    static let defaultQuery = FormTemplateQuery()

    let id: String
    let name: String

    var displayRepresentation: DisplayRepresentation {
        DisplayRepresentation(title: "\(name)")
    }
}

struct FormTemplateQuery: EntityStringQuery {
    func entities(for identifiers: [FormTemplateEntity.ID]) async throws -> [FormTemplateEntity] {
        let all = Self.all()
        return identifiers.compactMap { id in all.first { $0.id == id } }
    }

    func entities(matching string: String) async throws -> [FormTemplateEntity] {
        Self.all().filter { $0.name.localizedStandardContains(string) }
    }

    func suggestedEntities() async throws -> [FormTemplateEntity] {
        Self.all()
    }

    private static func all() -> [FormTemplateEntity] {
        ShortcutStore.load().templates.map { FormTemplateEntity(id: $0.id, name: $0.name) }
    }
}

/// A document in the library.
struct LibraryDocumentEntity: AppEntity {
    static var typeDisplayRepresentation: TypeDisplayRepresentation { "Document" }
    static let defaultQuery = LibraryDocumentQuery()

    let id: String
    let name: String
    let updated: Date

    var displayRepresentation: DisplayRepresentation {
        let date = updated.formatted(date: .abbreviated, time: .omitted)
        return DisplayRepresentation(title: "\(name)", subtitle: "\(date)")
    }
}

struct LibraryDocumentQuery: EntityStringQuery {
    func entities(for identifiers: [LibraryDocumentEntity.ID]) async throws -> [LibraryDocumentEntity] {
        let all = Self.all()
        return identifiers.compactMap { id in all.first { $0.id == id } }
    }

    func entities(matching string: String) async throws -> [LibraryDocumentEntity] {
        Self.all().filter { $0.name.localizedStandardContains(string) }
    }

    /// Newest first, as the page lists them.
    func suggestedEntities() async throws -> [LibraryDocumentEntity] {
        Self.all()
    }

    private static func all() -> [LibraryDocumentEntity] {
        ShortcutStore.load().docs.map { LibraryDocumentEntity(id: $0.id, name: $0.name, updated: $0.updated) }
    }
}

// MARK: Intents

struct FillTemplateIntent: AppIntent {
    static let title: LocalizedStringResource = "Fill Template"
    static let openAppWhenRun = true

    @Parameter(title: "Template")
    var template: FormTemplateEntity

    @Parameter(title: "Keep My Details", default: false)
    var keepDetails: Bool

    static var parameterSummary: some ParameterSummary {
        Summary("Fill \(\.$template)") {
            \.$keepDetails
        }
    }

    @MainActor
    func perform() async throws -> some IntentResult {
        IntentInbox.shared.send(.fillTemplate(id: template.id, keepDetails: keepDetails))
        return .result()
    }
}

struct OpenDocumentIntent: AppIntent {
    static let title: LocalizedStringResource = "Open Document"
    static let openAppWhenRun = true

    @Parameter(title: "Document")
    var document: LibraryDocumentEntity

    static var parameterSummary: some ParameterSummary {
        Summary("Open \(\.$document)")
    }

    @MainActor
    func perform() async throws -> some IntentResult {
        IntentInbox.shared.send(.openDocument(id: document.id))
        return .result()
    }
}

#if os(iOS)
struct ScanFormIntent: AppIntent {
    static let title: LocalizedStringResource = "Scan Form"
    static let openAppWhenRun = true

    @MainActor
    func perform() async throws -> some IntentResult {
        guard DocumentScanner.isAvailable else { throw ScanUnavailable() }
        IntentInbox.shared.send(.scan)
        return .result()
    }
}

struct ScanUnavailable: Error, CustomLocalizedStringResourceConvertible {
    var localizedStringResource: LocalizedStringResource { "No document camera on this device." }
}
#endif

// MARK: Siri phrases

/// Every phrase names the app once. The template and document phrases list what the page last posted; AppModel
/// calls updateAppShortcutParameters() when those lists change.
struct SuitUpShortcuts: AppShortcutsProvider {
    #if os(iOS)
    static var appShortcuts: [AppShortcut] {
        AppShortcut(
            intent: FillTemplateIntent(),
            phrases: [
                "Fill a template in \(.applicationName)",
                "Fill \(\.$template) in \(.applicationName)",
            ],
            shortTitle: "Fill Template",
            systemImageName: "doc.on.doc"
        )
        AppShortcut(
            intent: OpenDocumentIntent(),
            phrases: [
                "Open a document in \(.applicationName)",
                "Open \(\.$document) in \(.applicationName)",
            ],
            shortTitle: "Open Document",
            systemImageName: "doc.text"
        )
        AppShortcut(
            intent: ScanFormIntent(),
            phrases: [
                "Scan a form with \(.applicationName)",
                "Scan with \(.applicationName)",
            ],
            shortTitle: "Scan Form",
            systemImageName: "doc.viewfinder"
        )
    }
    #else
    static var appShortcuts: [AppShortcut] {
        AppShortcut(
            intent: FillTemplateIntent(),
            phrases: [
                "Fill a template in \(.applicationName)",
                "Fill \(\.$template) in \(.applicationName)",
            ],
            shortTitle: "Fill Template",
            systemImageName: "doc.on.doc"
        )
        AppShortcut(
            intent: OpenDocumentIntent(),
            phrases: [
                "Open a document in \(.applicationName)",
                "Open \(\.$document) in \(.applicationName)",
            ],
            shortTitle: "Open Document",
            systemImageName: "doc.text"
        )
    }
    #endif
}
