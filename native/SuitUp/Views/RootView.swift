// Window content. The web canvas always sits at the bottom of the stack (it holds the data and must stay
// loaded); native screens cover it in the library, and only floating glass controls sit over it while a
// document is open. iPhone and iPad use a tab bar; the Mac uses a split view with a glass sidebar.
import SwiftUI
import UniformTypeIdentifiers

enum AppTab: String, Hashable, CaseIterable, Identifiable {
    case documents
    case signature
    case details
    case settings
    /// Not a screen: the "+" beside the tab bar, which opens the file importer.
    case add

    static let sections: [AppTab] = [.documents, .signature, .details, .settings]

    var id: Self { self }

    var title: String {
        switch self {
        case .documents: "Documents"
        case .signature: "Signature"
        case .details: "Details"
        case .settings: "Settings"
        case .add: "Import"
        }
    }

    var symbol: String {
        switch self {
        case .documents: "doc.on.doc"
        case .signature: "signature"
        case .details: "person.text.rectangle"
        case .settings: "gearshape"
        case .add: "plus"
        }
    }
}

struct RootView: View {
    @Environment(AppModel.self) private var model
    @Environment(AppLock.self) private var lock
    @Environment(\.scenePhase) private var scenePhase
    @AppStorage("appearance") private var appearance = Appearance.dark

    var body: some View {
        @Bindable var model = model
        PlatformRoot()
            .modifier(ThemeReporter())
            .modifier(PasswordPrompt())
            .overlay(alignment: .top) { ToastView() }
            .overlay {
                if model.app.busy { BusyView(text: model.progress) }
            }
            .lockCover()
            .sheet(item: $model.inkRequest) { request in
                InkPadSheet(request: request)
                    .lockCover()
            }
            .fileImporter(isPresented: $model.picker, allowedContentTypes: model.picking.types) { result in
                if case .success(let url) = result { model.picked(url) }
            }
            .dropDestination(for: DroppedPDF.self) { items, _ in
                guard let item = items.first else { return false }
                model.open(name: item.name, data: item.data)
                return true
            }
            .importsDeviceScans()
            .documentScanner(isPresented: scanning)
            .documentHandoff()
            #if os(iOS)
            .onOpenURL { url in model.open(url: url) }
            #endif
            .onChange(of: scenePhase, initial: true) { _, phase in
                model.scenePhase(phase)
                lock.scenePhase(phase)
            }
            .sensoryFeedback(.success, trigger: model.successTick)
            .sensoryFeedback(.selection, trigger: model.selectTick)
            .tint(Palette.accent)
            .preferredColorScheme(appearance.scheme)
    }

    /// The document camera (Scan, or Scan Form from Siri and Shortcuts), held back while the lock screen is up.
    private var scanning: Binding<Bool> {
        Binding(
            get: { model.scanning && !lock.locked },
            set: { model.scanning = $0 }
        )
    }
}

/// Asks for the password of a protected PDF while the page waits for it.
private struct PasswordPrompt: ViewModifier {
    @Environment(AppModel.self) private var model
    @Environment(AppLock.self) private var lock
    @State private var shown = false
    @State private var password = ""

    func body(content: Content) -> some View {
        let ask = model.app.ask
        content
            .alert(ask?.retry == true ? "Wrong password" : "Password", isPresented: $shown) {
                SecureField("Password", text: $password)
                Button("Open") { answer(password) }
                Button("Cancel", role: .cancel) { answer(nil) }
            } message: {
                Text(ask?.name ?? "")
            }
            .onChange(of: ask) { _, next in
                shown = next != nil && !lock.locked
            }
            // The system shows alerts above the lock screen. Hide it while locked and ask again once unlocked; the
            // page keeps waiting for the answer.
            .onChange(of: lock.locked) { _, locked in
                if locked { password = "" }
                shown = !locked && model.app.ask != nil
            }
    }

    private func answer(_ value: String?) {
        model.answerPassword(value)
        password = ""
    }
}

/// Tells the page which appearance is in effect, so the canvas matches the native chrome.
private struct ThemeReporter: ViewModifier {
    @Environment(AppModel.self) private var model
    @Environment(\.colorScheme) private var scheme

    func body(content: Content) -> some View {
        content.onChange(of: scheme, initial: true) { _, scheme in
            model.applyTheme(scheme)
        }
    }
}

#if os(iOS)
private struct PlatformRoot: View {
    @Environment(AppModel.self) private var model
    @State private var tab = AppTab.documents
    /// The glass tab bar's height, and how far it sits below the bottom safe area; the screens keep their last card or
    /// row clear of it.
    @State private var barHeight: CGFloat = 54
    @State private var barDrop: CGFloat = 0

    var body: some View {
        ZStack {
            HUDBackground()
            CanvasView(webView: model.web.webView)
                .ignoresSafeArea()
            if model.app.open {
                DocumentScreen()
            } else if !model.app.showsPageDialog {
                tabs
                tabBar
            }
        }
        .task { await Showcase.run(model) }
    }

    /// The four screens. TabView keeps each one's state while another is shown; its own bar is hidden for GlassTabBar.
    private var tabs: some View {
        TabView(selection: $tab) {
            Tab("Documents", systemImage: "doc.on.doc", value: AppTab.documents) {
                LibraryView().tabScreen(clearance: clearance)
            }
            Tab("Signature", systemImage: "signature", value: AppTab.signature) {
                SignatureScreen().tabScreen(clearance: clearance)
            }
            Tab("Details", systemImage: "person.text.rectangle", value: AppTab.details) {
                DetailsScreen().tabScreen(clearance: clearance)
            }
            Tab("Settings", systemImage: "gearshape", value: AppTab.settings) {
                SettingsScreen().tabScreen(clearance: clearance)
            }
        }
    }

    /// Room under a screen's content, above its bottom safe area: the bar and an 8-point gap.
    private var clearance: CGFloat {
        barHeight - barDrop + 8
    }

    /// GlassTabBar on the bottom edge. With a home indicator it dips into the bottom safe area as the system bar does;
    /// with a Home button it keeps 8 points off the edge. It ignores the keyboard, so it stays under it while typing.
    private var tabBar: some View {
        GeometryReader { proxy in
            let drop = Self.drop(bottomInset: proxy.safeAreaInsets.bottom)
            GlassTabBar(selection: $tab) { model.importing = true }
                .dynamicTypeSize(...DynamicTypeSize.xLarge)
                .background {
                    GeometryReader { bar in
                        Color.clear.onChange(of: bar.size.height, initial: true) { _, height in
                            barHeight = height
                        }
                    }
                }
                .padding(.horizontal, 16)
                .offset(y: drop)
                .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .bottom)
                .onChange(of: drop, initial: true) { _, value in
                    barDrop = value
                }
        }
        .ignoresSafeArea(.keyboard, edges: .bottom)
    }

    /// Points the bar sits below the bottom safe area's edge: 12 on a phone with a home indicator (20 above the screen
    /// edge, where the system bar sits), none where the inset is small (landscape, iPad), and -8 with no inset.
    private static func drop(bottomInset: CGFloat) -> CGFloat {
        bottomInset > 0 ? min(12, max(0, bottomInset - 20)) : -8
    }
}

private extension View {
    /// One screen in the tab view: the system tab bar hidden (GlassTabBar replaces it) and `clearance` points of room at
    /// the bottom, so content scrolls under the glass bar and the last card or row still comes clear of it.
    func tabScreen(clearance: CGFloat) -> some View {
        toolbarVisibility(.hidden, for: .tabBar)
            .safeAreaPadding(.bottom, clearance)
    }
}

/// The tab bar: one glass capsule with the four screens, icon over label, and Import in its own glass circle beside it.
/// Drawn here instead of by TabView so the selection is a small pill around the selected icon and label that never
/// reaches a neighbour. The caller caps Dynamic Type (labels hold at xLarge on a 375-point phone); a long press shows
/// an item large, as in the system bars.
private struct GlassTabBar: View {
    @Binding var selection: AppTab
    let onImport: () -> Void
    @Namespace private var pill
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    /// One label line, scaled with the labels' text style, so the Import circle is exactly as tall as the capsule.
    @ScaledMetric(relativeTo: .caption2) private var labelLine: CGFloat = 13

    private static let inset: CGFloat = 4

    private var height: CGFloat {
        TabBarItem.height(labelLine: labelLine) + 2 * Self.inset
    }

    var body: some View {
        GlassEffectContainer(spacing: 8) {
            HStack(spacing: 8) {
                HStack(spacing: 0) {
                    ForEach(AppTab.sections) { tab in
                        TabBarItem(tab: tab, selected: selection == tab, labelLine: labelLine, pill: pill) {
                            selection = tab
                        }
                    }
                }
                .padding(Self.inset)
                .hudGlass(Capsule())
                .accessibilityElement(children: .contain)
                .accessibilityAddTraits(.isTabBar)
                Button(action: onImport) {
                    Image(systemName: AppTab.add.symbol)
                        .font(.system(size: 20, weight: .semibold))
                        .foregroundStyle(Palette.text)
                        .frame(width: height, height: height)
                        .contentShape(Circle())
                }
                .buttonStyle(.plain)
                .hudGlass(Circle())
                .accessibilityLabel(AppTab.add.title)
                .accessibilityShowsLargeContentViewer()
            }
            .frame(maxWidth: 440)
        }
        .animation(reduceMotion ? nil : .snappy(duration: 0.28), value: selection)
    }
}

/// One screen in GlassTabBar. The whole cell takes the tap; the pill hugs the icon and label with a few points to spare.
private struct TabBarItem: View {
    let tab: AppTab
    let selected: Bool
    let labelLine: CGFloat
    let pill: Namespace.ID
    let action: () -> Void
    @Environment(\.colorScheme) private var scheme

    private static let icon: CGFloat = 20
    private static let pad: CGFloat = 5

    static func height(labelLine: CGFloat) -> CGFloat {
        icon + 2 + labelLine + 2 * pad
    }

    var body: some View {
        Button(action: action) {
            VStack(spacing: 2) {
                Image(systemName: tab.symbol)
                    .font(.system(size: 17, weight: .semibold))
                    .frame(height: Self.icon)
                Text(tab.title)
                    .font(.hud(10, relativeTo: .caption2))
                    .textCase(.uppercase)
                    .tracking(0.3)
                    .lineLimit(1)
                    .minimumScaleFactor(0.8)
                    .frame(height: labelLine)
            }
            .foregroundStyle(foreground)
            .padding(.horizontal, 4)
            .padding(.vertical, Self.pad)
            .frame(minWidth: 52)
            .background {
                if selected {
                    Capsule()
                        .fill(Palette.accent.opacity(0.22))
                        .overlay { Capsule().strokeBorder(Palette.accent.opacity(0.6), lineWidth: 1) }
                        .matchedGeometryEffect(id: "pill", in: pill)
                }
            }
            .padding(.horizontal, 1)
            .frame(maxWidth: .infinity)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(tab.title)
        .accessibilityAddTraits(selected ? .isSelected : [])
        .accessibilityShowsLargeContentViewer()
    }

    /// Cyan on the pill in dark mode. In light mode cyan on the pale pill is too faint for 10-point text (about 2.4:1),
    /// so the selected item takes the dark text colour and the others the secondary one.
    private var foreground: Color {
        if scheme == .dark { return selected ? Palette.accent : Palette.text }
        return selected ? Palette.text : Palette.secondary
    }
}
#else
private struct PlatformRoot: View {
    @Environment(AppModel.self) private var model
    @State private var section: AppTab? = .documents

    var body: some View {
        NavigationSplitView {
            List(selection: $section) {
                ForEach(AppTab.sections) { tab in
                    Label(tab.title, systemImage: tab.symbol)
                        .tag(tab)
                }
            }
            .navigationSplitViewColumnWidth(min: 180, ideal: 210, max: 280)
        } detail: {
            ZStack {
                HUDBackground()
                    .backgroundExtensionEffect()
                CanvasView(webView: model.web.webView)
                if showsDocument {
                    DocumentScreen()
                } else if !model.app.showsPageDialog {
                    sectionView
                }
            }
            .toolbar { toolbar }
        }
        .onChange(of: model.app.open) { _, open in
            if open { section = .documents }
        }
    }

    private var showsDocument: Bool {
        model.app.open && section == .documents
    }

    @ViewBuilder
    private var sectionView: some View {
        switch section ?? .documents {
        case .signature: SignatureScreen()
        case .details: DetailsScreen()
        case .settings: SettingsScreen()
        default: LibraryView()
        }
    }

    @ToolbarContentBuilder
    private var toolbar: some ToolbarContent {
        if showsDocument {
            ToolbarItem(placement: .navigation) {
                Button("Documents", systemImage: "chevron.left") { model.back() }
                    .help("All documents")
            }
            ToolbarItem(placement: .principal) {
                Text(model.doc?.title ?? "")
                    .hudLabel(14)
                    .lineLimit(1)
            }
            ToolbarItemGroup(placement: .primaryAction) {
                Button("Undo", systemImage: "arrow.uturn.backward") { model.undo() }
                    .disabled(!(model.doc?.canUndo ?? false))
                Button("Redo", systemImage: "arrow.uturn.forward") { model.redo() }
                    .disabled(!(model.doc?.canRedo ?? false))
                Button("Send for signature", systemImage: "signature") { model.sendForSignature() }
                Button("Print", systemImage: "printer") { model.printCurrent() }
                Button("Share", systemImage: "square.and.arrow.up") { model.export(.share) }
            }
        } else if (section ?? .documents) == .documents {
            ToolbarItem(placement: .primaryAction) {
                Button("Import", systemImage: "plus") { model.importing = true }
                    .help("Open a PDF (⌘O)")
            }
        }
    }
}
#endif

/// A PDF dropped on the window from Files, Finder or another app.
struct DroppedPDF: Transferable, Sendable {
    let name: String
    let data: Data

    static var transferRepresentation: some TransferRepresentation {
        FileRepresentation(importedContentType: .pdf) { received in
            DroppedPDF(name: received.file.lastPathComponent, data: try Data(contentsOf: received.file))
        }
    }
}

/// Messages from the page ("Filled 12") and errors, as a glass capsule at the top.
private struct ToastView: View {
    @Environment(AppModel.self) private var model
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        GlassEffectContainer {
            if let toast = model.toast {
                Text(toast.text)
                    .font(.subheadline.weight(.medium))
                    .foregroundStyle(Palette.text)
                    .padding(.horizontal, 18)
                    .padding(.vertical, 10)
                    .hudGlass(Capsule(), interactive: false)
                    .glassEffectTransition(.materialize)
                    .task(id: toast.id) {
                        try? await Task.sleep(for: .seconds(3))
                        if model.toast?.id == toast.id { model.toast = nil }
                    }
            }
        }
        .padding(.top, model.app.open ? topClearance : 8)
        .padding(.horizontal, 24)
        .animation(reduceMotion ? nil : .snappy, value: model.toast)
        .allowsHitTesting(false)
    }

    private var topClearance: CGFloat {
        #if os(iOS)
        60
        #else
        12
        #endif
    }
}

/// Shown while a document opens. Under the spinner, the page's own progress text while a scan is read
/// ("Reading scan… 2/3"), as written: not uppercased.
struct BusyView: View {
    var text: String?

    var body: some View {
        GlassEffectContainer(spacing: 12) {
            VStack(spacing: 12) {
                ProgressView()
                    .controlSize(.large)
                    .tint(Palette.accent)
                    .frame(width: 72, height: 72)
                    .hudGlass(Circle(), interactive: false)
                if let text {
                    Text(text)
                        .font(.hud(16, relativeTo: .subheadline))
                        .tracking(0.8)
                        .monospacedDigit()
                        .foregroundStyle(Palette.text)
                        .lineLimit(1)
                        .padding(.horizontal, 18)
                        .frame(minHeight: 38)
                        .hudGlass(Capsule(), interactive: false)
                }
            }
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(text ?? "Opening")
    }
}

extension View {
    /// The lock screen, or the privacy cover while the lock is on and the app is away or inactive. Goes on the window
    /// and on every sheet and full-screen cover: the system presents those above the window's own overlays, so without
    /// it a sheet stays usable behind the lock and shows in the app switcher.
    func lockCover() -> some View {
        modifier(LockCover())
    }
}

extension View {
    /// Closes a confirmation dialog when the app locks. The system shows dialogs above the lock screen, where their
    /// buttons (Delete, Clear) would still work.
    func closesOnLock(_ isPresented: Binding<Bool>) -> some View {
        modifier(CloseOnLock(isPresented: isPresented))
    }
}

private struct CloseOnLock: ViewModifier {
    @Environment(AppLock.self) private var lock
    @Binding var isPresented: Bool

    func body(content: Content) -> some View {
        content.onChange(of: lock.locked) { _, locked in
            if locked { isPresented = false }
        }
    }
}

private struct LockCover: ViewModifier {
    @Environment(AppLock.self) private var lock
    @Environment(\.scenePhase) private var scenePhase

    func body(content: Content) -> some View {
        content.overlay {
            if lock.locked {
                LockView()
            } else if lock.coversContent(scenePhase) {
                PrivacyCover()
            }
        }
    }
}

/// Covers the window while the lock is on and the app is off screen or inactive: the mark, never a document. A click
/// (Mac) checks the lock and lifts it, so a missed wake or unlock notice can't leave it up.
private struct PrivacyCover: View {
    @Environment(AppLock.self) private var lock

    var body: some View {
        ZStack {
            HUDBackground()
            JarvisMark(size: 96)
        }
        .contentShape(Rectangle())
        .onTapGesture { lock.resume() }
    }
}

private struct LockView: View {
    @Environment(AppLock.self) private var lock

    var body: some View {
        ZStack {
            HUDBackground()
            VStack(spacing: 28) {
                JarvisMark(size: 96)
                Text("Locked")
                    .hudLabel(22, bold: true, relativeTo: .title2)
                    .foregroundStyle(Palette.text)
                Button {
                    lock.unlock()
                } label: {
                    ProminentLabel(text: "Unlock")
                        .frame(width: 180)
                }
                .buttonStyle(.glassProminent)
                .tint(Palette.cyan)
                .controlSize(.large)
            }
        }
    }
}
