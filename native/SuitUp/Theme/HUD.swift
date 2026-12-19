// Shared JARVIS pieces: the cyan Liquid Glass surface, the backdrop, the arc-reactor mark and screen titles.
import SwiftUI
#if os(iOS)
import UIKit
#else
import AppKit
#endif

/// Liquid Glass tinted cyan with a faint cyan rim, for the floating controls.
/// Under Reduce Transparency it becomes a solid #06202A panel, as the design asks.
struct HUDGlass<S: InsettableShape>: ViewModifier {
    let shape: S
    var interactive = true
    var strong = false
    @Environment(\.accessibilityReduceTransparency) private var reduceTransparency
    @Environment(\.colorScheme) private var scheme

    func body(content: Content) -> some View {
        // The rim is part of the content, so it moves with the glass when it reacts to touch.
        let rimmed = content.overlay {
            shape.strokeBorder(Palette.rim, lineWidth: strong ? 1.5 : 1)
        }
        if reduceTransparency {
            rimmed.background(Palette.panel, in: shape)
        } else {
            rimmed.glassEffect(.regular.tint(tint).interactive(interactive), in: shape)
        }
    }

    private var tint: Color {
        let base = scheme == .dark ? 0.18 : 0.10
        return Palette.accent.opacity(strong ? base * 2 : base)
    }
}

extension View {
    func hudGlass<S: InsettableShape>(_ shape: S, interactive: Bool = true, strong: Bool = false) -> some View {
        modifier(HUDGlass(shape: shape, interactive: interactive, strong: strong))
    }
}

/// Deep blue-black with a cyan glow from the top and a faint dot grid, so glass has something to refract.
struct HUDBackground: View {
    @Environment(\.colorScheme) private var scheme

    var body: some View {
        let dark = scheme == .dark
        let dot = Palette.accent.opacity(dark ? 0.16 : 0.12)
        ZStack {
            Palette.background
            RadialGradient(
                colors: [Palette.accent.opacity(dark ? 0.16 : 0.10), .clear],
                center: .top,
                startRadius: 0,
                endRadius: 560
            )
            Canvas { context, size in
                let step: CGFloat = 18
                var dots = Path()
                var y = step / 2
                while y < size.height {
                    var x = step / 2
                    while x < size.width {
                        dots.addEllipse(in: CGRect(x: x - 0.8, y: y - 0.8, width: 1.6, height: 1.6))
                        x += step
                    }
                    y += step
                }
                context.fill(dots, with: .color(dot))
            }
        }
        .ignoresSafeArea()
        .accessibilityHidden(true)
    }
}

/// The arc-reactor mark (public/brand/jarvis.svg) drawn natively so it scales and follows the accent.
struct JarvisMark: View {
    var size: CGFloat = 28

    private static let outerDash: [CGFloat] = [30, 6, 10, 6, 52, 8, 20, 25]
    private static let innerDash: [CGFloat] = [24, 34, 16, 42]

    var body: some View {
        let unit = size / 64
        ZStack {
            Circle()
                .stroke(Palette.accent.opacity(0.6), style: StrokeStyle(lineWidth: 2 * unit, dash: Self.outerDash.map { $0 * unit }))
                .frame(width: 50 * unit, height: 50 * unit)
            Circle()
                .stroke(Palette.accent, style: StrokeStyle(lineWidth: 3.2 * unit, lineCap: .round, dash: Self.innerDash.map { $0 * unit }))
                .frame(width: 37 * unit, height: 37 * unit)
            Circle()
                .fill(Color(red: 6 / 255, green: 32 / 255, blue: 46 / 255))
                .overlay {
                    Circle().stroke(Palette.accent, lineWidth: 2 * unit)
                }
                .frame(width: 22 * unit, height: 22 * unit)
            Circle()
                .fill(Color(red: 191 / 255, green: 243 / 255, blue: 1))
                .frame(width: 10 * unit, height: 10 * unit)
        }
        .frame(width: size, height: size)
        .shadow(color: Palette.accent.opacity(0.55), radius: size / 8)
        .accessibilityHidden(true)
    }
}

/// In-content screen title row: mark, uppercase Rajdhani with a cyan glow, then the screen's round buttons, on one
/// line around one vertical centre. Scrolls with the content; there is no bar and no background behind it.
/// The title never wraps: it gets the room the buttons leave and shrinks to fit (DOCUMENTS beside three buttons on a
/// 375-point phone), and stops growing at accessibility sizes where shrinking could no longer hold it.
struct ScreenTitle<Trailing: View>: View {
    let text: String
    let trailing: Trailing

    init(_ text: String, @ViewBuilder trailing: () -> Trailing) {
        self.text = text
        self.trailing = trailing()
    }

    var body: some View {
        HStack(spacing: 10) {
            JarvisMark(size: 26)
            Text(text)
                .font(.hud(24, bold: true, relativeTo: .title2))
                .textCase(.uppercase)
                .tracking(1.4)
                .foregroundStyle(Palette.text)
                .lineLimit(1)
                .minimumScaleFactor(0.5)
                .allowsTightening(true)
                .dynamicTypeSize(...DynamicTypeSize.accessibility3)
                .shadow(color: Palette.accent.opacity(0.6), radius: 8)
                .accessibilityAddTraits(.isHeader)
                .layoutPriority(1)
            Spacer(minLength: 0)
            trailing
        }
        .frame(minHeight: 44)
        .padding(.top, 4)
    }
}

extension ScreenTitle where Trailing == EmptyView {
    init(_ text: String) {
        self.init(text) { EmptyView() }
    }
}

/// Icon over a one-line label: one item in the glass bars (the iPhone tab bar and the document tool capsule), drawn
/// here once so the two bars match. The caller puts BarPill behind the selected item and caps Dynamic Type on the bar.
struct BarItemLabel: View {
    let title: String
    let symbol: String
    let selected: Bool
    @Environment(\.colorScheme) private var scheme
    /// One label line, scaled with the label's text style.
    @ScaledMetric(relativeTo: .caption2) private var labelLine: CGFloat = 13

    private static let icon: CGFloat = 20
    private static let pad: CGFloat = 5

    init(title: String, symbol: String, selected: Bool) {
        self.title = title
        self.symbol = symbol
        self.selected = selected
    }

    /// The item's height when one label line is `labelLine` points.
    static func height(labelLine: CGFloat) -> CGFloat {
        icon + 2 + labelLine + 2 * pad
    }

    var body: some View {
        VStack(spacing: 2) {
            Image(systemName: symbol)
                .font(.system(size: 17, weight: .semibold))
                .frame(height: Self.icon)
            Text(title)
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
    }

    /// Cyan when selected in dark mode. In light mode cyan on the pale pill is too faint for 10-point text (about
    /// 2.4:1), so the selected item takes the dark text colour and the others the secondary one.
    private var foreground: Color {
        if scheme == .dark { return selected ? Palette.accent : Palette.text }
        return selected ? Palette.text : Palette.secondary
    }
}

/// The small pill behind the selected BarItemLabel, the same size as the label. The caller adds
/// matchedGeometryEffect so the pill slides between the items of one bar.
struct BarPill: View {
    var body: some View {
        Capsule()
            .fill(Palette.accent.opacity(0.22))
            .overlay { Capsule().strokeBorder(Palette.accent.opacity(0.6), lineWidth: 1) }
    }
}

/// Small uppercase section label.
struct SectionLabel: View {
    let text: String

    init(_ text: String) {
        self.text = text
    }

    var body: some View {
        Text(text)
            .hudLabel(13, relativeTo: .footnote)
            .foregroundStyle(Palette.secondary)
    }
}

/// Bright cyan call to action with dark text (glassProminent, tinted).
struct ProminentLabel: View {
    let text: String

    var body: some View {
        Text(text)
            .hudLabel(16, bold: true, relativeTo: .headline)
            .foregroundStyle(Palette.onCyan)
            .frame(maxWidth: .infinity)
            .frame(minHeight: 30)
    }
}

/// Decodes a base64 data URL (thumbnails, ink) into an image.
func imageFromDataURL(_ dataURL: String) -> Image? {
    guard let comma = dataURL.firstIndex(of: ","),
          let data = Data(base64Encoded: String(dataURL[dataURL.index(after: comma)...]))
    else { return nil }
    #if os(iOS)
    return UIImage(data: data).map { Image(uiImage: $0) }
    #else
    return NSImage(data: data).map { Image(nsImage: $0) }
    #endif
}
