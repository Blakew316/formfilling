// Floating glass controls over the open document. The page canvas underneath is the web app; there is no bar.
// iPhone/iPad: back, title and share/print float at the top. Mac: those live in the window toolbar.
// Both: the tool capsule floats above the bottom edge and drives the canvas over the bridge.
import SwiftUI

struct DocumentScreen: View {
    @Environment(AppModel.self) private var model
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var showAutofill = false
    @State private var fillOnDismiss = false
    @Namespace private var glass
    @Namespace private var sheetSource

    var body: some View {
        let doc = model.doc
        let tool = doc?.tool.flatMap(Tool.init(rawValue:))
        VStack(spacing: 0) {
            #if os(iOS)
            topBar(doc)
            #endif
            Spacer(minLength: 0)
            GlassEffectContainer(spacing: 10) {
                VStack(spacing: 10) {
                    if let tool {
                        HintCapsule(text: tool.hint) { model.select(nil) }
                            .glassEffectID("hint", in: glass)
                            .glassEffectTransition(reduceMotion ? .materialize : .matchedGeometry)
                    }
                    ToolCapsule(
                        selected: tool,
                        sheetSource: sheetSource,
                        onAutofill: { showAutofill = true },
                        onSelect: { model.select($0) }
                    )
                    .glassEffectID("tools", in: glass)
                }
            }
            .animation(reduceMotion ? .easeInOut(duration: 0.15) : .snappy(duration: 0.32), value: tool)
        }
        .padding(.horizontal, 16)
        .padding(.top, 4)
        .padding(.bottom, 8)
        .background {
            // Reads the device safe area (a reader that ignores it reports it) to tell the page how far to pad.
            GeometryReader { proxy in
                Color.clear.onChange(of: proxy.safeAreaInsets, initial: true) { _, insets in
                    #if os(iOS)
                    model.setInsets(top: insets.top + Self.topClearance, bottom: insets.bottom + Self.bottomClearance)
                    #else
                    model.setInsets(top: Self.topClearance, bottom: insets.bottom + Self.bottomClearance)
                    #endif
                }
            }
            .ignoresSafeArea()
        }
        .sheet(isPresented: $showAutofill, onDismiss: {
            // Fill once the sheet is gone: Auto-fill may need to present the signature pad first.
            if fillOnDismiss {
                fillOnDismiss = false
                model.autofill()
            }
        }) {
            AutofillSheet(fill: $fillOnDismiss)
                .lockCover()
                #if os(iOS)
                .navigationTransition(.zoom(sourceID: "autofill", in: sheetSource))
                #endif
        }
    }

    /// Canvas space the controls cover, beyond the safe area: top bar (iOS) and tool capsule.
    #if os(iOS)
    private static let topClearance: CGFloat = 56
    #else
    private static let topClearance: CGFloat = 0
    #endif
    private static let bottomClearance: CGFloat = 78

    #if os(iOS)
    private func topBar(_ doc: DocStatus?) -> some View {
        GlassEffectContainer(spacing: 8) {
            HStack(spacing: 12) {
                GlassIconButton(symbol: "chevron.left", label: "All documents") { model.back() }
                    .hudGlass(Circle())
                Spacer(minLength: 0)
                HStack(spacing: 0) {
                    GlassIconButton(symbol: "signature", label: "Send for signature") { model.sendForSignature() }
                    GlassIconButton(symbol: "printer", label: "Print") { model.printCurrent() }
                    GlassIconButton(symbol: "square.and.arrow.up", label: "Share", busy: doc?.saving == true) { model.export(.share) }
                }
                .padding(.horizontal, 2)
                .hudGlass(Capsule())
            }
            .overlay {
                Text(doc?.title ?? "")
                    .hudLabel(15, relativeTo: .headline)
                    .foregroundStyle(Palette.text)
                    .lineLimit(1)
                    .padding(.horizontal, 16)
                    .frame(height: 44)
                    .hudGlass(Capsule(), interactive: false)
                    .padding(.horizontal, 152)
                    .accessibilityAddTraits(.isHeader)
            }
        }
    }
    #endif
}

/// A 44-point symbol button with no surface of its own; the caller puts it on glass.
struct GlassIconButton: View {
    let symbol: String
    let label: String
    var busy = false
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            Group {
                if busy {
                    ProgressView().controlSize(.small)
                } else {
                    Image(systemName: symbol)
                        .font(.system(size: 17, weight: .semibold))
                }
            }
            .foregroundStyle(Palette.text)
            .frame(width: 44, height: 44)
            .contentShape(Circle())
        }
        .buttonStyle(.plain)
        .disabled(busy)
        .accessibilityLabel(label)
    }
}

/// "Tap page to add text  ✕" while a tool is armed. Tapping it disarms the tool.
private struct HintCapsule: View {
    let text: String
    let onCancel: () -> Void

    var body: some View {
        Button(action: onCancel) {
            HStack(spacing: 10) {
                Text(text)
                    .font(.subheadline.weight(.medium))
                Image(systemName: "xmark")
                    .font(.footnote.weight(.bold))
            }
            .foregroundStyle(Palette.text)
            .padding(.horizontal, 16)
            .frame(height: 40)
            .contentShape(Capsule())
        }
        .buttonStyle(.plain)
        .hudGlass(Capsule())
        .accessibilityLabel("\(text). Cancel")
    }
}

/// Auto-fill, Sign, Text, Date, Check and More (initials, markup) in one glass capsule.
/// The armed tool gets a brighter pill that slides between cells.
private struct ToolCapsule: View {
    let selected: Tool?
    let sheetSource: Namespace.ID
    let onAutofill: () -> Void
    let onSelect: (Tool) -> Void
    @Namespace private var pill
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        HStack(spacing: 2) {
            ToolCell(title: "Auto-fill", symbol: "wand.and.stars", selected: false, action: onAutofill)
                #if os(iOS)
                .matchedTransitionSource(id: "autofill", in: sheetSource)
                #endif
            ForEach(Tool.main) { tool in
                ToolCell(title: tool.title, symbol: tool.symbol, selected: selected == tool) { onSelect(tool) }
                    .background { pillBackground(selected == tool) }
            }
            moreMenu
                .background { pillBackground(extra != nil) }
        }
        .padding(5)
        .hudGlass(Capsule())
        .animation(reduceMotion ? nil : .snappy(duration: 0.28), value: selected)
    }

    /// The armed tool when it is one of the More tools; the More cell then shows it.
    private var extra: Tool? {
        selected.flatMap { Tool.more.contains($0) ? $0 : nil }
    }

    private var moreMenu: some View {
        Menu {
            ForEach(Tool.more) { tool in
                Button(tool.title, systemImage: tool.symbol) { onSelect(tool) }
            }
        } label: {
            ToolCellLabel(title: extra?.title ?? "More", symbol: extra?.symbol ?? "ellipsis.circle", selected: extra != nil)
        }
        .menuStyle(.button)
        .buttonStyle(.plain)
        .menuIndicator(.hidden)
        .accessibilityLabel(extra.map { "More tools, \($0.title) selected" } ?? "More tools")
    }

    @ViewBuilder
    private func pillBackground(_ on: Bool) -> some View {
        if on {
            Capsule()
                .fill(Palette.accent.opacity(0.22))
                .overlay { Capsule().strokeBorder(Palette.accent.opacity(0.6), lineWidth: 1) }
                .matchedGeometryEffect(id: "pill", in: pill)
        }
    }
}

private struct ToolCell: View {
    let title: String
    let symbol: String
    let selected: Bool
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            ToolCellLabel(title: title, symbol: symbol, selected: selected)
        }
        .buttonStyle(.plain)
        .accessibilityLabel(title)
        .accessibilityAddTraits(selected ? .isSelected : [])
    }
}

private struct ToolCellLabel: View {
    let title: String
    let symbol: String
    let selected: Bool

    var body: some View {
        VStack(spacing: 3) {
            Image(systemName: symbol)
                .font(.system(size: 18, weight: .semibold))
                .symbolEffect(.bounce, value: selected)
            Text(title)
                .hudLabel(10, relativeTo: .caption2)
                .lineLimit(1)
                .minimumScaleFactor(0.75)
        }
        .foregroundStyle(selected ? Palette.accent : Palette.text)
        // Six cells fit a 375-point-wide phone: labels shrink a little rather than push the capsule off screen.
        .frame(minWidth: 50, minHeight: 50)
        .padding(.horizontal, 1)
        .contentShape(Capsule())
    }
}
