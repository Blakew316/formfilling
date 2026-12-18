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

/// In-content screen title: mark plus uppercase Rajdhani with a cyan glow. Scrolls with the content; there is no bar.
struct ScreenTitle: View {
    let text: String

    init(_ text: String) {
        self.text = text
    }

    var body: some View {
        HStack(spacing: 10) {
            JarvisMark(size: 30)
            Text(text)
                .hudLabel(30, bold: true, relativeTo: .largeTitle)
                .foregroundStyle(Palette.text)
                .shadow(color: Palette.accent.opacity(0.6), radius: 10)
        }
        .padding(.top, 8)
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(.isHeader)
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
