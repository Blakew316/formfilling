// App state mirrored from the web app, and every action the native controls can take.
// The web app stays the source of truth for documents, details and signatures; this keeps a copy to draw from.
import Observation
import SwiftUI
import UniformTypeIdentifiers
#if os(macOS)
import AppKit
#endif

enum ExportIntent {
    case share
    case save
}

enum InkRole: String, Sendable {
    case signature
    case initials

    var title: String {
        switch self {
        case .signature: "Signature"
        case .initials: "Initials"
        }
    }
}

/// A request to draw ink, and what to do once it is saved.
struct InkRequest: Identifiable {
    enum FollowUp {
        case autofill
        case tool(Tool)
    }

    let id = UUID()
    let role: InkRole
    var then: FollowUp?
}

struct Toast: Identifiable, Equatable {
    let id = UUID()
    let text: String
}

/// Page tools. Raw values match Tool in src/state/editor.ts.
enum Tool: String, CaseIterable, Identifiable, Sendable {
    case signature
    case text
    case date
    case check
    case initials
    case strike
    case highlight
    case whiteout
    case pen

    /// Shown as cells in the tool capsule; the rest are under More.
    static let main: [Tool] = [.signature, .text, .date, .check]
    static let more: [Tool] = [.initials, .strike, .highlight, .whiteout, .pen]

    var id: String { rawValue }

    var title: String {
        switch self {
        case .signature: "Sign"
        case .text: "Text"
        case .date: "Date"
        case .check: "Check"
        case .initials: "Initials"
        case .strike: "Strike"
        case .highlight: "Highlight"
        case .whiteout: "White-out"
        case .pen: "Pen"
        }
    }

    var symbol: String {
        switch self {
        case .signature: "signature"
        case .text: "textformat"
        case .date: "calendar"
        case .check: "checkmark.square"
        case .initials: "character.cursor.ibeam"
        case .strike: "strikethrough"
        case .highlight: "highlighter"
        case .whiteout: "rectangle.fill"
        case .pen: "pencil.tip"
        }
    }

    /// Ink this tool needs before it can be used.
    var ink: InkRole? {
        switch self {
        case .signature: .signature
        case .initials: .initials
        default: nil
        }
    }

    var hint: String {
        #if os(macOS)
        let verb = "Click"
        #else
        let verb = "Tap"
        #endif
        switch self {
        case .signature: return "\(verb) page to sign"
        case .text: return "\(verb) page to add text"
        case .date: return "\(verb) page to add date"
        case .check: return "\(verb) page to add check"
        case .initials: return "\(verb) page to initial"
        case .strike: return "Drag across text to strike"
        case .highlight: return "Drag to highlight"
        case .whiteout: return "Drag to cover"
        case .pen: return "Draw on the page"
        }
    }
}

@MainActor
@Observable
final class AppModel {
    let web = WebController()
    let cloud = CloudSync()
    private let server: LocalServer
    /// Newer pages from the website (WebUpdate.swift).
    private let pages: WebUpdate

    private(set) var ready = false
    /// When the page in use was built (its web.json), for Settings; nil for a page without one.
    private(set) var pageBuilt: String?
    private(set) var app = AppStatus(open: false, busy: false, error: nil, ask: nil)
    /// Shown under the busy indicator while a scan is read ("Reading scan… 2/3"), exactly as the page words it.
    private(set) var progress: String?
    private(set) var doc: DocStatus?
    private(set) var docs: [DocSummary] = []
    private(set) var profile = Profile()
    private(set) var signature: Ink?
    private(set) var initials: Ink?
    var toast: Toast?
    /// The file picker is up; `picking` says what for.
    var picker = false
    private(set) var picking = FilePick.open
    /// Import PDF (the picker for opening a document).
    var importing: Bool {
        get { picker && picking == .open }
        set { if newValue { pick(.open) } else { picker = false } }
    }
    /// The document camera is up (iPhone, iPad): Scan in Documents, or Scan Form from Siri and Shortcuts.
    var scanning = false
    var inkRequest: InkRequest?
    private(set) var successTick = 0
    private(set) var selectTick = 0

    /// The page has read its library and posted it under "shortcuts" (Shortcuts.swift); until then, a document
    /// missing from `known` may simply not be listed yet.
    @ObservationIgnored private var libraryLoaded = false
    @ObservationIgnored private var known: Set<String> = []
    /// A document to open once the library has it (Handoff, Open Document), and the timer that gives up on it.
    @ObservationIgnored private var pendingOpen: String?
    @ObservationIgnored private var pendingExpiry: Task<Void, Never>?
    @ObservationIgnored private var profileSeq = 0
    @ObservationIgnored private var exportIntent = ExportIntent.share
    @ObservationIgnored private var theme = "dark"
    @ObservationIgnored private var insets: (top: Int, bottom: Int)?
    /// A downloaded page waiting for a moment with no document open (servePendingPage).
    @ObservationIgnored private var pendingPage: PageCopy?

    init() {
        let bundled = (Bundle.main.resourceURL ?? Bundle.main.bundleURL).appendingPathComponent("Web", isDirectory: true)
        let pages = WebUpdate(bundled: bundled)
        self.pages = pages
        server = LocalServer(root: pages.current.root)
        pageBuilt = pages.current.manifest?.built
        web.onMessage = { [weak self] message in self?.handle(message) }
        IntentInbox.shared.connect { [weak self] request in self?.route(request) }
        cloud.connect(web)
        server.start()
        web.load()
    }

    // MARK: Lifecycle

    func scenePhase(_ phase: ScenePhase) {
        switch phase {
        case .active:
            server.start()
            web.reloadIfNeeded()
            cloud.resume()
            updatePage()
        case .background:
            #if os(iOS)
            // iOS suspends the socket in the background; release the port cleanly and bind again on return.
            server.stop()
            #endif
        default:
            break
        }
    }

    // MARK: Page updates

    /// Looks for a newer page on the website and serves it once nothing is open.
    private func updatePage() {
        Task { @MainActor [weak self] in
            guard let self, let page = await self.pages.checkIfDue() else { return }
            self.pendingPage = page
            self.servePendingPage()
        }
    }

    /// Serves a downloaded page from a fresh load, only while no document, page dialog or password prompt is up:
    /// what the page holds is saved, and the library shows over the reload.
    private func servePendingPage() {
        guard let page = pendingPage, ready, !app.open, !app.busy, app.modal != true, app.ask == nil else { return }
        pendingPage = nil
        server.setRoot(page.root)
        pageBuilt = page.manifest?.built
        web.load()
        WebUpdate.prune(keeping: page.root)
    }

    // MARK: Messages from the page

    private func handle(_ message: BridgeMessage) {
        switch message {
        case .ready:
            ready = true
            progress = nil
            // A page that has just loaded has no document open. One it replaced (its web process ended) never said
            // it closed, and a stale doc keeps Export and Print enabled and stops Open Document reopening that id.
            doc = nil
            // A reloaded page starts counting profile edits from zero again.
            profileSeq = 0
            web.call("setTheme", [theme])
            if let insets { web.call("insets", [String(insets.top), String(insets.bottom)]) }
        case .app(let status):
            if let error = status.error, error != app.error { show(error) }
            if !status.busy { progress = nil }
            app = status
            servePendingPage()
        case .doc(let status):
            if let status, status.sealed, status.id != doc?.id { show("Sealed PDF. Editing voids the seal.") }
            // An Export (⌘E) that ended at the page's blanks check sends no file; it must not turn a later Batch zip
            // into a save panel.
            if status == nil { exportIntent = .share }
            doc = status
        case .library(let list):
            docs = list
            WidgetShelf.update(list)
        case .saved(let saved):
            // Ignore echoes of older edits while typing in Details. Before "ready" the page has had none of them (calls
            // wait until then): a reloaded page counts from zero and sends its stored details first, which must stand.
            if !web.isReady || saved.seq >= profileSeq { profile = saved.profile }
            signature = saved.signature
            initials = saved.initials
        case .share(let name, let data):
            let intent = exportIntent
            exportIntent = .share
            #if os(macOS)
            if intent == .save {
                Exporter.save(data, name: name)
            } else {
                Exporter.share(data, name: name)
            }
            #else
            _ = intent
            Exporter.share(data, name: name)
            #endif
        case .shareLink(let url, let title):
            Exporter.shareLink(url, title: title)
        case .print(let data):
            Exporter.printPDF(data, title: doc?.title ?? "Suit Up")
        case .ocr(let id, let line, let data):
            Task {
                let words = await TextReader.words(pgm: data, line: line)
                web.call("ocrDone", [id, words])
            }
        case .haptic(let style):
            if style == "success" { successTick += 1 } else { selectTick += 1 }
        case .toast(let text):
            show(text)
        case .progress(let text):
            progress = text
        case .sync(let message):
            cloud.receive(message)
        case .shortcuts(let lists):
            libraryLoaded = true
            known = Set(lists.docs.map(\.id))
            if ShortcutStore.save(lists) { SuitUpShortcuts.updateAppShortcutParameters() }
            resolvePendingOpen()
        }
    }

    func show(_ text: String) {
        toast = Toast(text: text)
    }

    // MARK: Library

    /// Opens a PDF from the file importer, Files, Finder or a drop.
    func open(url: URL) {
        guard let data = read(url) else { return }
        open(name: url.lastPathComponent, data: data)
    }

    /// The Home Screen widget's links: suitup://open/<id> reopens a document, suitup://scan starts a scan.
    func openLink(_ url: URL) {
        switch url.host() {
        case "open":
            let id = url.lastPathComponent
            if !id.isEmpty, id != "/" { openSaved(id) }
        case "scan":
            if DocumentScanner.isAvailable { scanning = true }
        default:
            break
        }
    }

    func pick(_ what: FilePick) {
        picking = what
        picker = true
    }

    /// A file chosen in the picker, handled as `picking` asked.
    func picked(_ url: URL) {
        switch picking {
        case .open:
            open(url: url)
        case .batch(let id):
            // Batch reads the CSV in the page and shows its steps over the library (AppStatus.showsPageDialog).
            guard let data = read(url, limit: 5 * 1024 * 1024, tooBig: "CSV is over 5 MB.") else { return }
            web.call("openBatch", [id, url.lastPathComponent], blob: data)
        case .verify:
            guard let data = read(url) else { return }
            web.call("verifyFile", [url.lastPathComponent], blob: data)
        }
    }

    /// Reads a picked or opened file inside its security scope, or says why it couldn't.
    private func read(_ url: URL, limit: Int = 80 * 1024 * 1024, tooBig: String = "File is over 80 MB.") -> Data? {
        let scoped = url.startAccessingSecurityScopedResource()
        defer { if scoped { url.stopAccessingSecurityScopedResource() } }
        let size = (try? url.resourceValues(forKeys: [.fileSizeKey]).fileSize) ?? 0
        guard size <= limit else {
            show(tooBig)
            return nil
        }
        guard let data = try? Data(contentsOf: url) else {
            show("Couldn’t read \(url.lastPathComponent)")
            return nil
        }
        return data
    }

    func open(name: String, data: Data) {
        guard data.count <= 80 * 1024 * 1024 else { return show("File is over 80 MB.") }
        // The bytes go through LocalServer; the page gets openPdf(name, token).
        web.call("openPdf", [name], blob: data)
    }

    func openSaved(_ id: String) { web.call("openSaved", [id]) }
    /// The page's Sent list (links sent for signature) as a dialog over the library.
    func showSent() { web.call("showSent") }
    func delete(_ id: String) { web.call("deleteDoc", [id]) }
    func printSaved(_ id: String) { web.call("printDoc", [id]) }

    func share(_ id: String) {
        exportIntent = .share
        web.call("shareDoc", [id])
    }

    // MARK: Handoff, Siri and Shortcuts

    /// Runs a Siri or Shortcuts request (Intents.swift). Calls to the page wait in the bridge until it is ready.
    private func route(_ request: ShortcutRequest) {
        switch request {
        case .fillTemplate(let id, let keepDetails):
            // The page resolves the template to its newest copy and runs Fill again, closing any open document first.
            web.call("fillTemplate", [id, keepDetails ? "mine" : "blank"])
        case .openDocument(let id):
            openWhenAvailable(id)
        case .scan:
            scanning = true
        }
    }

    /// How long a handed-off document may take to arrive through iCloud before it is no longer opened.
    private static let arrivalWindow = Duration.seconds(60)

    /// Opens a library document handed off from another device or asked for by Open Document. Waits for the page to
    /// list its library; if the document is not in it yet (iCloud still bringing it), says so and opens it when it
    /// arrives, for up to a minute.
    func openWhenAvailable(_ id: String) {
        pendingExpiry?.cancel()
        pendingExpiry = nil
        pendingOpen = id
        resolvePendingOpen()
    }

    private func resolvePendingOpen() {
        guard libraryLoaded, let id = pendingOpen else { return }
        if known.contains(id) {
            pendingOpen = nil
            pendingExpiry?.cancel()
            pendingExpiry = nil
            if doc?.id != id { openSaved(id) }
        } else if pendingExpiry == nil {
            show("Not on this device yet")
            pendingExpiry = Task { @MainActor [weak self] in
                try? await Task.sleep(for: Self.arrivalWindow)
                guard !Task.isCancelled, let self, self.pendingOpen == id else { return }
                self.pendingOpen = nil
                self.pendingExpiry = nil
            }
        }
    }

    // MARK: Open document

    func back() { web.call("back") }
    func undo() { web.call("undo") }
    func redo() { web.call("redo") }
    func nextBlank() { web.call("next") }
    func zoom(_ step: String) { web.call("zoom", [step]) }

    func autofill() {
        selectTick += 1
        if doc?.needsSignature == true, signature == nil {
            inkRequest = InkRequest(role: .signature, then: .autofill)
        } else {
            web.call("autofill")
        }
    }

    /// Places the person's signatures and initials, and the dates on their lines, in one pass. The page asks for
    /// the signature or initials first when one is not saved.
    func sign() {
        guard doc != nil else { return }
        selectTick += 1
        web.call("sign")
    }

    /// Selects a page tool; selecting the current one turns it off. Asks for the signature or initials first if missing.
    func select(_ tool: Tool?) {
        selectTick += 1
        let next = tool?.rawValue == doc?.tool ? nil : tool
        if let next, let role = next.ink, ink(for: role) == nil {
            inkRequest = InkRequest(role: role, then: .tool(next))
            return
        }
        web.call("tool", [next?.rawValue ?? ""])
    }

    func ink(for role: InkRole) -> Ink? {
        role == .signature ? signature : initials
    }

    /// Answers the page's password prompt for a protected PDF; nil cancels the open.
    func answerPassword(_ password: String?) {
        web.call("password", [password ?? ""])
    }

    func export(_ intent: ExportIntent) {
        guard doc != nil else { return }
        exportIntent = intent
        web.call("exportPdf")
    }

    func printCurrent() {
        guard doc != nil else { return }
        web.call("print")
    }

    /// Opens the page's "Send for signature" dialog for the open document.
    func sendForSignature() {
        guard doc != nil else { return }
        web.call("send")
    }

    #if os(macOS)
    /// ⌘Z goes to a focused text field if there is one, otherwise to the open document.
    func undoCommand() {
        if doc != nil, !(NSApp.keyWindow?.firstResponder is NSText) { undo() } else { NSApp.sendAction(Selector(("undo:")), to: nil, from: nil) }
    }

    func redoCommand() {
        if doc != nil, !(NSApp.keyWindow?.firstResponder is NSText) { redo() } else { NSApp.sendAction(Selector(("redo:")), to: nil, from: nil) }
    }
    #endif

    // MARK: Details, ink, appearance

    func setProfile(_ next: Profile) {
        guard next != profile else { return }
        profile = next
        profileSeq += 1
        web.call("setProfile", [json(next), String(profileSeq)])
    }

    func setInk(_ ink: Ink?, role: InkRole) {
        switch role {
        case .signature: signature = ink
        case .initials: initials = ink
        }
        web.call("setInk", [role.rawValue, ink.map { json($0) } ?? ""])
    }

    /// Saves ink drawn for a request, then carries on with what asked for it.
    func finish(_ request: InkRequest, with ink: Ink) {
        setInk(ink, role: request.role)
        switch request.then {
        case .autofill: web.call("autofill")
        case .tool(let tool): web.call("tool", [tool.rawValue])
        case nil: break
        }
    }

    func clearDetails() {
        profile = Profile()
        signature = nil
        initials = nil
        web.call("clearDetails")
    }

    func applyTheme(_ scheme: ColorScheme) {
        theme = scheme == .dark ? "dark" : "light"
        web.call("setTheme", [theme])
    }

    /// Space the floating controls cover at the top and bottom of the canvas, in points.
    func setInsets(top: CGFloat, bottom: CGFloat) {
        let next = (top: Int(top.rounded()), bottom: Int(bottom.rounded()))
        if let insets, insets.top == next.top, insets.bottom == next.bottom { return }
        insets = next
        web.call("insets", [String(next.top), String(next.bottom)])
    }

    private func json<T: Encodable>(_ value: T) -> String {
        guard let data = try? JSONEncoder().encode(value) else { return "null" }
        return String(decoding: data, as: UTF8.self)
    }
}

/// What the file picker is choosing.
enum FilePick: Equatable {
    /// A PDF to open.
    case open
    /// A CSV for Batch, filling the saved document with this id once per row.
    case batch(String)
    /// A PDF to check with Verify a copy.
    case verify

    var types: [UTType] {
        switch self {
        case .open, .verify: [.pdf]
        case .batch: [.commaSeparatedText, .plainText]
        }
    }
}
