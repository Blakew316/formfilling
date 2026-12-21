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
        // Step by step is up in the page: its sheet takes the screen, so the bars step aside until it closes.
        let guide = doc?.guide == true
        VStack(spacing: 0) {
            #if os(iOS)
            if !guide {
                topBar(doc)
                    .transition(.move(edge: .top).combined(with: .opacity))
            }
            #endif
            Spacer(minLength: 0)
            if !guide {
                tools(tool)
                    .transition(.move(edge: .bottom).combined(with: .opacity))
            }
        }
        .animation(reduceMotion ? .easeInOut(duration: 0.15) : .smooth(duration: 0.32), value: guide)
        .padding(.horizontal, 16)
        .padding(.top, 4)
        .padding(.bottom, 8)
        .background {
            // Reads the device safe area to tell the page how far to pad. The reader keeps to the safe area: one that
            // ignores it reports zero insets, and the page then puts its navigator and Step by step under the top bar.
            GeometryReader { proxy in
                Color.clear.onChange(of: proxy.safeAreaInsets, initial: true) { _, insets in
                    #if os(iOS)
                    model.setInsets(top: insets.top + Self.topClearance, bottom: insets.bottom + Self.bottomClearance)
                    #else
                    model.setInsets(top: Self.topClearance, bottom: insets.bottom + Self.bottomClearance)
                    #endif
                }
            }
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
    /// 8 below the capsule, the capsule (53 tall, 56 at its xLarge cap), 10 above it, the next-step button (about 44)
    /// and 8 above that.
    private static let bottomClearance: CGFloat = 126

    /// The armed tool's hint over the tool capsule, in one glass container so the hint morphs out of the capsule.
    private func tools(_ tool: Tool?) -> some View {
        GlassEffectContainer(spacing: 10) {
            VStack(spacing: 10) {
                if let tool {
                    HintCapsule(text: tool.hint) { model.select(nil) }
                        .glassEffectID("hint", in: glass)
                        .glassEffectTransition(reduceMotion ? .materialize : .matchedGeometry)
                } else if let stage = Stage(model.doc) {
                    StageButton(stage: stage) {
                        switch stage {
                        case .fill: model.nextBlank()
                        case .sign: model.sign()
                        case .send: model.export(.share)
                        }
                    }
                    .frame(maxWidth: .infinity, alignment: .trailing)
                    .transition(.opacity.combined(with: .scale(scale: 0.9, anchor: .bottomTrailing)))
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

    #if os(iOS)
    /// Back, the document's name and share/print on one row. The name takes the room between the two controls and
    /// centres in it (147 points on a 375-point phone), shrinking a little before it truncates.
    private func topBar(_ doc: DocStatus?) -> some View {
        GlassEffectContainer(spacing: 8) {
            HStack(spacing: 8) {
                GlassIconButton(symbol: "chevron.left", label: "All documents") { model.back() }
                    .hudGlass(Circle())
                Text(doc?.title ?? "")
                    .hudLabel(15, relativeTo: .headline)
                    .foregroundStyle(Palette.text)
                    .lineLimit(1)
                    .minimumScaleFactor(0.8)
                    .allowsTightening(true)
                    .padding(.horizontal, 16)
                    .frame(height: 44)
                    .hudGlass(Capsule(), interactive: false)
                    .accessibilityAddTraits(.isHeader)
                    .frame(maxWidth: .infinity)
                HStack(spacing: 0) {
                    GlassIconButton(symbol: "signature", label: "Send for signature") { model.sendForSignature() }
                    GlassIconButton(symbol: "printer", label: "Print") { model.printCurrent() }
                    GlassIconButton(symbol: "square.and.arrow.up", label: "Share", busy: doc?.saving == true) { model.export(.share) }
                }
                .padding(.horizontal, 2)
                .hudGlass(Capsule())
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

/// The open document's next step, one button over the tools: fill what is left (Step by step), then sign every
/// signature, initials and signing date in one pass, then send the finished copy.
private enum Stage: Equatable {
    case fill(Int)
    case sign(Int)
    case send

    init?(_ doc: DocStatus?) {
        guard let doc else { return nil }
        let ink = min(doc.unsigned ?? 0, doc.left)
        if doc.left - ink > 0 {
            self = .fill(doc.left - ink)
        } else if ink > 0 {
            self = .sign(ink)
        } else {
            self = .send
        }
    }

    var title: String {
        switch self {
        case .fill(let n): "Fill · \(n) left"
        case .sign(let n): n == 1 ? "Sign · 1 place" : "Sign · \(n) places"
        case .send: "Send"
        }
    }

    var symbol: String {
        switch self {
        case .fill: "list.bullet.rectangle.portrait"
        case .sign: "signature"
        case .send: "paperplane.fill"
        }
    }
}

private struct StageButton: View {
    let stage: Stage
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            Label(stage.title, systemImage: stage.symbol)
                .hudLabel(15, bold: true, relativeTo: .headline)
                .foregroundStyle(Palette.onCyan)
                .padding(.horizontal, 4)
                .frame(minHeight: 28)
                .contentTransition(.numericText())
        }
        .buttonStyle(.glassProminent)
        .tint(Palette.cyan)
        .accessibilityLabel(stage.title)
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

/// Auto-fill, Sign, Text, Date, Check and More (initials, markup) in one glass capsule, styled like the iPhone tab bar
/// (BarItemLabel, BarPill). The armed tool gets a small pill that hugs its icon and label and slides between cells.
/// Cells hug their labels, 2 points apart: 332 points wide on a 375-point phone (343 available). Dynamic Type stops at
/// xLarge, where the longest labels shrink a little; a long press shows a cell large.
private struct ToolCapsule: View {
    let selected: Tool?
    let sheetSource: Namespace.ID
    let onAutofill: () -> Void
    let onSelect: (Tool) -> Void
    @Namespace private var pill
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        HStack(spacing: 0) {
            ToolCell(title: "Auto-fill", symbol: "wand.and.stars", selected: false, action: onAutofill)
                #if os(iOS)
                .matchedTransitionSource(id: "autofill", in: sheetSource)
                #endif
                .padding(.horizontal, 1)
            ForEach(Tool.main) { tool in
                ToolCell(title: tool.title, symbol: tool.symbol, selected: selected == tool) { onSelect(tool) }
                    .background { pillBackground(selected == tool) }
                    .padding(.horizontal, 1)
            }
            moreMenu
                .background { pillBackground(extra != nil) }
                .padding(.horizontal, 1)
        }
        .padding(4)
        .dynamicTypeSize(...DynamicTypeSize.xLarge)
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
            BarItemLabel(title: extra?.title ?? "More", symbol: extra?.symbol ?? "ellipsis.circle", selected: extra != nil)
                .symbolEffect(.bounce, value: extra != nil)
                .contentShape(Capsule())
        }
        .menuStyle(.button)
        .buttonStyle(.plain)
        .menuIndicator(.hidden)
        .accessibilityLabel(extra.map { "More tools, \($0.title) selected" } ?? "More tools")
        #if os(iOS)
        .accessibilityShowsLargeContentViewer()
        #endif
    }

    /// The pill sits outside the cell's button or menu, exactly its size, so it never reaches the next cell.
    @ViewBuilder
    private func pillBackground(_ on: Bool) -> some View {
        if on {
            BarPill().matchedGeometryEffect(id: "pill", in: pill)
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
            BarItemLabel(title: title, symbol: symbol, selected: selected)
                .symbolEffect(.bounce, value: selected)
                .contentShape(Capsule())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(title)
        .accessibilityAddTraits(selected ? .isSelected : [])
        #if os(iOS)
        .accessibilityShowsLargeContentViewer()
        #endif
    }
}
