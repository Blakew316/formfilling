// Apple Pencil pad for iPhone and iPad: PencilKit ink that thickens with pressure, with the system's
// palm rejection. A finger draws on iPhone, and on iPad unless Settings > Apple Pencil > Only Draw with
// Apple Pencil is on. Saved the same way as the Mac pad: a trimmed transparent PNG at 3x.
#if os(iOS)
import PencilKit
import SwiftUI
import UIKit

/// A PencilKit canvas in SwiftUI. `drawing` follows every stroke. Bump `revision` after changing
/// `drawing` from outside (Clear, a new ink colour): only then is the canvas's drawing replaced.
@MainActor
struct PencilPad: UIViewRepresentable {
    @Binding var drawing: PKDrawing
    var revision: Int
    var color: UIColor
    var width: CGFloat

    func makeCoordinator() -> Coordinator { Coordinator(drawing: $drawing) }

    func makeUIView(context: Context) -> PKCanvasView {
        let canvas = PKCanvasView()
        canvas.backgroundColor = .clear
        canvas.isOpaque = false
        canvas.isScrollEnabled = false
        // The pad is white in both appearances; without this, dark mode lightens dark ink on screen.
        canvas.overrideUserInterfaceStyle = .light
        canvas.drawingPolicy = Self.policy
        canvas.drawing = drawing
        canvas.delegate = context.coordinator
        context.coordinator.revision = revision
        apply(to: canvas, context.coordinator)
        return canvas
    }

    func updateUIView(_ canvas: PKCanvasView, context: Context) {
        let coordinator = context.coordinator
        coordinator.drawing = $drawing
        let policy = Self.policy
        if canvas.drawingPolicy != policy { canvas.drawingPolicy = policy }
        apply(to: canvas, coordinator)
        if coordinator.revision != revision {
            coordinator.revision = revision
            coordinator.applying = true
            canvas.drawing = drawing
            coordinator.applying = false
        }
    }

    /// Sets the pen only when its colour or width changed, so a stroke in progress is left alone.
    private func apply(to canvas: PKCanvasView, _ coordinator: Coordinator) {
        guard coordinator.color != color || coordinator.width != width else { return }
        coordinator.color = color
        coordinator.width = width
        canvas.tool = PKInkingTool(.pen, color: color, width: width)
    }

    /// iPhone: any touch draws. iPad: the Apple Pencil setting decides whether a finger draws too.
    private static var policy: PKCanvasViewDrawingPolicy {
        guard UIDevice.current.userInterfaceIdiom == .pad else { return .anyInput }
        return UIPencilInteraction.prefersPencilOnlyDrawing ? .pencilOnly : .anyInput
    }

    @MainActor
    final class Coordinator: NSObject, PKCanvasViewDelegate {
        var drawing: Binding<PKDrawing>
        var revision = 0
        var applying = false
        var color: UIColor?
        var width: CGFloat = 0

        init(drawing: Binding<PKDrawing>) {
            self.drawing = drawing
        }

        func canvasViewDrawingDidChange(_ canvasView: PKCanvasView) {
            guard !applying else { return }
            drawing.wrappedValue = canvasView.drawing
        }
    }
}

extension PKDrawing {
    /// The same strokes in another ink colour; shape and pressure are kept.
    func recolored(_ color: UIColor) -> PKDrawing {
        PKDrawing(strokes: strokes.map { stroke in
            PKStroke(ink: PKInk(stroke.ink.inkType, color: color), path: stroke.path, transform: stroke.transform, mask: stroke.mask)
        })
    }
}

/// Renders the drawing cropped to its ink plus `margin` at 3x, as a transparent PNG data URL:
/// the same contract as `renderInk`.
@MainActor
func renderPencilInk(_ drawing: PKDrawing, margin: CGFloat) -> Ink? {
    guard !drawing.strokes.isEmpty else { return nil }
    let rect = drawing.bounds.insetBy(dx: -margin, dy: -margin)
    guard rect.width > 0, rect.height > 0 else { return nil }
    var image: UIImage?
    // Render as seen on the white pad: in dark mode PencilKit would otherwise lighten dark ink.
    UITraitCollection(userInterfaceStyle: .light).performAsCurrent {
        image = drawing.image(from: rect, scale: 3)
    }
    guard let png = image?.pngData() else { return nil }
    return Ink(src: "data:image/png;base64," + png.base64EncodedString(), aspect: Double(rect.width / rect.height))
}
#endif
