// JARVIS palette and type. Colours live in Assets.xcassets with a light and a dark value each.
import CoreText
import SwiftUI

enum Palette {
    /// Cyan accent: #00E6FF dark, #0096B4 light. Kept separate from AccentColor because macOS
    /// replaces the app accent with the user's system accent unless they chose multicolour.
    static let accent = Color("HUDAccent")
    static let background = Color("HUDBackground")
    /// Solid stand-in for glass under Reduce Transparency: #06202A dark.
    static let panel = Color("HUDPanel")
    static let text = Color("HUDText")
    static let secondary = Color("HUDSecondary")
    static let card = Color("HUDCard")
    static let rim = Color("HUDRim")
    /// Prominent buttons: bright cyan with dark text in both appearances.
    static let cyan = Color(red: 0, green: 230 / 255, blue: 1)
    static let onCyan = Color(red: 0, green: 0.2, blue: 0.24)
    /// Ink colours, matching INK_COLORS in src/ui/ink.ts.
    static let inkBlack = Color(red: 17 / 255, green: 17 / 255, blue: 20 / 255)
    static let inkBlue = Color(red: 18 / 255, green: 51 / 255, blue: 143 / 255)
}

enum HUDFont {
    /// Registers the bundled Rajdhani faces for this process. Call once at launch.
    static func register() {
        for url in Bundle.main.urls(forResourcesWithExtension: "ttf", subdirectory: nil) ?? [] {
            _ = CTFontManagerRegisterFontsForURL(url as CFURL, .process, nil)
        }
    }
}

extension Font {
    /// Rajdhani SemiBold (or Bold), scaling with Dynamic Type relative to `style`.
    static func hud(_ size: CGFloat, bold: Bool = false, relativeTo style: Font.TextStyle = .body) -> Font {
        .custom(bold ? "Rajdhani-Bold" : "Rajdhani-SemiBold", size: size, relativeTo: style)
    }
}

extension View {
    /// Titles, labels and buttons: uppercase Rajdhani with 0.12em tracking.
    func hudLabel(_ size: CGFloat, bold: Bool = false, relativeTo style: Font.TextStyle = .body) -> some View {
        font(.hud(size, bold: bold, relativeTo: style))
            .textCase(.uppercase)
            .tracking(size * 0.12)
    }
}

/// System / Light / Dark, stored in UserDefaults under "appearance". Dark is the default.
enum Appearance: String, CaseIterable, Identifiable {
    case system
    case light
    case dark

    var id: String { rawValue }

    var title: String {
        switch self {
        case .system: "System"
        case .light: "Light"
        case .dark: "Dark"
        }
    }

    var scheme: ColorScheme? {
        switch self {
        case .system: nil
        case .light: .light
        case .dark: .dark
        }
    }
}
