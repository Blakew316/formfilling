// Signature: the saved signature and initials, and the pad to draw them. The ink is sent to the page as a
// trimmed transparent PNG, the same format the web signature dialog produces. On iPhone and iPad the pad
// is PencilKit (PencilPad.swift): Apple Pencil pressure and palm rejection. The Mac keeps its own pad.
import ImageIO
#if os(iOS)
import PencilKit
import UIKit
#endif
import SwiftUI
import UniformTypeIdentifiers

struct SignatureScreen: View {
    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 24) {
                ScreenTitle("Signature")
                InkSlot(role: .signature)
                InkSlot(role: .initials)
            }
            .padding(.horizontal, 16)
            .padding(.bottom, 32)
            .frame(maxWidth: 640, alignment: .leading)
        }
        .background { HUDBackground() }
    }
}

private struct InkSlot: View {
    @Environment(AppModel.self) private var model
    let role: InkRole

    private var ink: Ink? { role == .signature ? model.signature : model.initials }
    private var shape: RoundedRectangle { RoundedRectangle(cornerRadius: 22, style: .continuous) }

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            SectionLabel(role.title)
            Button {
                model.inkRequest = InkRequest(role: role)
            } label: {
                ZStack {
                    shape.fill(Color.white.opacity(0.94))
                    if let ink, let image = imageFromDataURL(ink.src) {
                        image
                            .resizable()
                            .scaledToFit()
                            .padding(18)
                    } else {
                        Text("Draw")
                            .hudLabel(15)
                            .foregroundStyle(Color.black.opacity(0.45))
                    }
                }
                .frame(height: role == .signature ? 150 : 110)
                .overlay { shape.strokeBorder(Palette.rim, lineWidth: 1) }
                .contentShape(shape)
            }
            .buttonStyle(.plain)
            .accessibilityLabel(ink == nil ? "Draw \(role.title.lowercased())" : "Redraw \(role.title.lowercased())")
            if ink != nil {
                Button("Clear", role: .destructive) {
                    model.setInk(nil, role: role)
                }
                .font(.hud(14))
                .buttonStyle(.glass)
            }
        }
    }
}

/// Drawing pad in a sheet. Black or blue ink; Save trims to the strokes.
struct InkPadSheet: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    let request: InkRequest
    #if os(iOS)
    @State private var drawing = PKDrawing()
    /// Bumped when `drawing` is replaced here (Clear, colour), so the canvas takes it.
    @State private var revision = 0
    #else
    @State private var strokes: [[CGPoint]] = []
    @State private var current: [CGPoint] = []
    #endif
    @State private var blue = false

    private var hasInk: Bool {
        #if os(iOS)
        return !drawing.strokes.isEmpty
        #else
        return !strokes.isEmpty
        #endif
    }

    private static let lineWidth: CGFloat = 2.6
    private var color: Color { blue ? Palette.inkBlue : Palette.inkBlack }
    private var shape: RoundedRectangle { RoundedRectangle(cornerRadius: 22, style: .continuous) }
    private var padHeight: CGFloat { request.role == .signature ? 220 : 160 }

    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            HStack {
                Text(request.role.title)
                    .hudLabel(20, bold: true, relativeTo: .title3)
                Spacer()
                Picker("Ink", selection: $blue) {
                    Text("Black").tag(false)
                    Text("Blue").tag(true)
                }
                .pickerStyle(.segmented)
                .frame(width: 160)
            }
            ZStack(alignment: .bottomLeading) {
                shape.fill(Color.white)
                Rectangle()
                    .fill(Color.black.opacity(0.18))
                    .frame(height: 1)
                    .padding(.horizontal, 24)
                    .padding(.bottom, 44)
                #if os(iOS)
                PencilPad(drawing: $drawing, revision: revision, color: UIColor(color), width: Self.lineWidth)
                #else
                InkShape(strokes: strokes + [current])
                    .stroke(color, style: StrokeStyle(lineWidth: Self.lineWidth, lineCap: .round, lineJoin: .round))
                #endif
            }
            #if os(iOS)
            // Gives up height before the buttons do: at the medium detent on a small iPhone, or in landscape, a fixed
            // pad pushed Cancel and Save below the sheet's edge.
            .frame(minHeight: 100, idealHeight: padHeight, maxHeight: padHeight)
            #else
            .frame(height: padHeight)
            #endif
            .clipShape(shape)
            .overlay { shape.strokeBorder(Palette.rim, lineWidth: 1) }
            .contentShape(shape)
            #if !os(iOS)
            .gesture(
                DragGesture(minimumDistance: 0)
                    .onChanged { value in current.append(value.location) }
                    .onEnded { _ in
                        if !current.isEmpty { strokes.append(current) }
                        current = []
                    }
            )
            #endif
            .accessibilityLabel("Drawing area")
            HStack {
                Button("Clear") { clear() }
                    .buttonStyle(.glass)
                    .disabled(!hasInk)
                Spacer()
                Button("Cancel") { dismiss() }
                    .buttonStyle(.glass)
                Button {
                    save()
                } label: {
                    ProminentLabel(text: "Save")
                        .frame(width: 110)
                }
                .buttonStyle(.glassProminent)
                .tint(Palette.cyan)
                .disabled(!hasInk)
            }
            // Building with the iOS 27 SDK resets control size inside sheets; set it here.
            .controlSize(.large)
        }
        .padding(20)
        .foregroundStyle(Palette.text)
        .presentationDetents([.medium, .large])
        .interactiveDismissDisabled(hasInk)
        #if os(iOS)
        .onChange(of: blue) {
            drawing = drawing.recolored(UIColor(color))
            revision += 1
        }
        #endif
        #if os(macOS)
        .frame(width: 560)
        #endif
    }

    private func clear() {
        #if os(iOS)
        drawing = PKDrawing()
        revision += 1
        #else
        strokes = []
        #endif
    }

    private func save() {
        #if os(iOS)
        // drawing.bounds already reaches the ink's edge; the Mac pad's margin is the same distance past it.
        let ink = renderPencilInk(drawing, margin: Self.lineWidth * 1.5)
        #else
        let ink = renderInk(strokes: strokes, color: color, lineWidth: Self.lineWidth)
        #endif
        guard let ink else { return }
        model.finish(request, with: ink)
        dismiss()
    }
}

/// Smooth strokes through the touch points (quadratic curves through midpoints).
struct InkShape: Shape {
    var strokes: [[CGPoint]]

    nonisolated func path(in rect: CGRect) -> Path {
        var path = Path()
        for points in strokes {
            guard let first = points.first else { continue }
            path.move(to: first)
            if points.count == 1 {
                path.addLine(to: CGPoint(x: first.x + 0.1, y: first.y))
                continue
            }
            for index in 1..<points.count {
                let previous = points[index - 1]
                let point = points[index]
                path.addQuadCurve(to: CGPoint(x: (previous.x + point.x) / 2, y: (previous.y + point.y) / 2), control: previous)
            }
            path.addLine(to: points[points.count - 1])
        }
        return path
    }
}

/// Renders the strokes cropped to their bounds at 3x, as a transparent PNG data URL.
@MainActor
func renderInk(strokes: [[CGPoint]], color: Color, lineWidth: CGFloat) -> Ink? {
    let points = strokes.flatMap { $0 }
    guard let minX = points.map(\.x).min(), let maxX = points.map(\.x).max(),
          let minY = points.map(\.y).min(), let maxY = points.map(\.y).max()
    else { return nil }
    let pad = lineWidth * 2
    let bounds = CGRect(x: minX - pad, y: minY - pad, width: maxX - minX + pad * 2, height: maxY - minY + pad * 2)
    let shifted = strokes.map { stroke in stroke.map { CGPoint(x: $0.x - bounds.minX, y: $0.y - bounds.minY) } }
    let content = InkShape(strokes: shifted)
        .stroke(color, style: StrokeStyle(lineWidth: lineWidth, lineCap: .round, lineJoin: .round))
        .frame(width: bounds.width, height: bounds.height)
    let renderer = ImageRenderer(content: content)
    renderer.scale = 3
    guard let image = renderer.cgImage, let png = pngData(image) else { return nil }
    return Ink(src: "data:image/png;base64," + png.base64EncodedString(), aspect: Double(bounds.width / bounds.height))
}

private func pngData(_ image: CGImage) -> Data? {
    let data = NSMutableData()
    guard let destination = CGImageDestinationCreateWithData(data as CFMutableData, UTType.png.identifier as CFString, 1, nil) else { return nil }
    CGImageDestinationAddImage(destination, image, nil)
    guard CGImageDestinationFinalize(destination) else { return nil }
    return data as Data
}
