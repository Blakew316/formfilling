// Entry point: one window on every platform, the menu commands, and (Mac) Finder file opens.
import SwiftUI

@main
struct SuitUpApp: App {
    #if os(macOS)
    @NSApplicationDelegateAdaptor(AppDelegate.self) private var delegate
    #endif
    @State private var model = AppModel()
    @State private var lock = AppLock()
    @State private var updates = UpdateCheck()

    init() {
        HUDFont.register()
        Exporter.removeStaleFiles()
    }

    var body: some Scene {
        #if os(macOS)
        Window("Suit Up", id: "main") {
            root
                .frame(minWidth: 820, minHeight: 560)
                .onAppear { delegate.connect(model) }
        }
        .windowToolbarStyle(.unified(showsTitle: false))
        .windowResizability(.contentMinSize)
        .defaultSize(width: 1180, height: 820)
        .commands { AppCommands(model: model) }
        #else
        WindowGroup {
            root
        }
        .commands { AppCommands(model: model) }
        #endif
    }

    private var root: some View {
        RootView()
            .checksForUpdates(updates)
            .environment(model)
            .environment(lock)
            .environment(updates)
    }
}

/// ⌘O open, ⌘E export, ⌘P print, and on the Mac ⌘Z / ⇧⌘Z for the open document and File › Import from iPhone or iPad.
struct AppCommands: Commands {
    let model: AppModel

    var body: some Commands {
        CommandGroup(replacing: .newItem) {
            Button("Open…") { model.importing = true }
                .keyboardShortcut("o")
        }
        CommandGroup(replacing: .importExport) {
            Button("Export…") { model.export(.save) }
                .keyboardShortcut("e")
                .disabled(model.doc == nil)
        }
        CommandGroup(replacing: .printItem) {
            Button("Print…") { model.printCurrent() }
                .keyboardShortcut("p")
                .disabled(model.doc == nil)
        }
        #if os(macOS)
        CommandGroup(replacing: .undoRedo) {
            Button("Undo") { model.undoCommand() }
                .keyboardShortcut("z")
            Button("Redo") { model.redoCommand() }
                .keyboardShortcut("z", modifiers: [.command, .shift])
        }
        ImportFromDevicesCommands()
        #endif
    }
}

#if os(macOS)
/// Receives PDFs opened from Finder ("Open With", double-click, Dock drop), including at launch before the window exists.
@MainActor
final class AppDelegate: NSObject, NSApplicationDelegate {
    private weak var model: AppModel?
    private var pending: [URL] = []

    func application(_ application: NSApplication, open urls: [URL]) {
        guard let model else {
            pending.append(contentsOf: urls)
            return
        }
        for url in urls { model.open(url: url) }
    }

    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool {
        true
    }

    func connect(_ model: AppModel) {
        self.model = model
        for url in pending { model.open(url: url) }
        pending.removeAll()
    }
}
#endif
