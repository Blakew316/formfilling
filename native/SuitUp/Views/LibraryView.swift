// Documents: every PDF opened so far, newest first, as cards. Tap to reopen; long-press for Share, Print, Fill from
// CSV (Batch) and Delete. Sent (links out for signature) and Verify a copy sit by the title.
// Scan (iPhone and iPad with a camera) sits by the title, and by Import PDF when the library is empty.
import SwiftUI

struct LibraryView: View {
    @Environment(AppModel.self) private var model
    @Environment(UpdateCheck.self) private var updates

    private let columns = [GridItem(.adaptive(minimum: 150, maximum: 240), spacing: 12, alignment: .top)]

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 16) {
                ScreenTitle("Documents") {
                    // Neighbouring glass shares one container so each samples the background, not the other.
                    GlassEffectContainer(spacing: 8) {
                        HStack(spacing: 4) {
                            if (model.app.sent ?? 0) > 0 {
                                TitleButton(symbol: "paperplane", label: "Sent") { model.showSent() }
                            }
                            TitleButton(symbol: "checkmark.seal", label: "Verify a copy") { model.pick(.verify) }
                            if DocumentScanner.isAvailable && !model.docs.isEmpty {
                                TitleButton(symbol: "doc.viewfinder", label: "Scan") { model.scanning = true }
                            }
                        }
                    }
                }
                if let latest = updates.available {
                    UpdateButton(latest: latest) { updates.install() }
                }
                if model.docs.isEmpty {
                    EmptyLibrary { model.scanning = true }
                } else {
                    LazyVGrid(columns: columns, alignment: .leading, spacing: 12) {
                        ForEach(model.docs) { doc in
                            DocumentCard(doc: doc)
                        }
                    }
                }
            }
            .padding(.horizontal, 16)
            .padding(.bottom, 16)
        }
        .background { HUDBackground() }
    }
}

/// A round glass button in the title row: 40 points of glass inside a 44-point hit area.
private struct TitleButton: View {
    let symbol: String
    let label: String
    let action: () -> Void

    var body: some View {
        GlassIconButton(symbol: symbol, label: label, action: action)
            .hudGlass(Circle().inset(by: 2))
    }
}

private struct DocumentCard: View {
    @Environment(AppModel.self) private var model
    let doc: DocSummary
    @State private var confirmDelete = false

    /// Concentric with the thumbnail: card radius = thumbnail radius + padding.
    private var shape: RoundedRectangle { RoundedRectangle(cornerRadius: 18, style: .continuous) }

    var body: some View {
        Button {
            model.openSaved(doc.id)
        } label: {
            VStack(alignment: .leading, spacing: 6) {
                Thumbnail(dataURL: doc.thumb)
                VStack(alignment: .leading, spacing: 2) {
                    Text(doc.title)
                        .font(.hud(14, relativeTo: .subheadline))
                        .tracking(0.4)
                        .foregroundStyle(Palette.text)
                        .lineLimit(2)
                        .multilineTextAlignment(.leading)
                    HStack(spacing: 6) {
                        Text(subtitle)
                            .font(.caption2)
                            .foregroundStyle(Palette.secondary)
                            .lineLimit(1)
                        Spacer(minLength: 0)
                        if doc.signed { SignedPill() }
                    }
                }
            }
            .padding(8)
            .background(Palette.card, in: shape)
            .overlay { shape.strokeBorder(Palette.rim, lineWidth: 1) }
            .contentShape(shape)
        }
        .buttonStyle(.plain)
        .contextMenu {
            Button("Share", systemImage: "square.and.arrow.up") { model.share(doc.id) }
            Button("Print", systemImage: "printer") { model.printSaved(doc.id) }
            Button("Fill from CSV", systemImage: "tablecells") { model.pick(.batch(doc.id)) }
            Button("Delete", systemImage: "trash", role: .destructive) { confirmDelete = true }
        }
        .confirmationDialog("Delete \(doc.title)?", isPresented: $confirmDelete, titleVisibility: .visible) {
            Button("Delete", role: .destructive) { model.delete(doc.id) }
        }
        .closesOnLock($confirmDelete)
        .accessibilityLabel("\(doc.title), \(subtitle)\(doc.signed ? ", signed" : "")")
    }

    private var subtitle: String {
        let pages = doc.pages == 1 ? "1 page" : "\(doc.pages) pages"
        let date = doc.updated.formatted(.dateTime.month(.abbreviated).day())
        guard let left = doc.left, left > 0 else { return "\(pages) · \(date)" }
        return "\(left) left · \(pages) · \(date)"
    }
}

private struct Thumbnail: View {
    let dataURL: String?
    @State private var image: Image?

    var body: some View {
        Color.clear
            .aspectRatio(0.78, contentMode: .fit)
            .overlay {
                if let image {
                    image.resizable().scaledToFill()
                } else {
                    Image(systemName: "doc.text")
                        .font(.title)
                        .foregroundStyle(Palette.secondary)
                }
            }
            .background(Palette.panel)
            .clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous))
            .task(id: dataURL) {
                image = dataURL.flatMap(imageFromDataURL)
            }
    }
}

private struct SignedPill: View {
    var body: some View {
        Text("Signed")
            .hudLabel(10, relativeTo: .caption2)
            .foregroundStyle(Palette.accent)
            .padding(.horizontal, 8)
            .padding(.vertical, 3)
            .background(Palette.panel, in: Capsule())
            .overlay { Capsule().strokeBorder(Palette.accent.opacity(0.6), lineWidth: 1) }
    }
}

private struct EmptyLibrary: View {
    @Environment(AppModel.self) private var model
    let scan: () -> Void

    var body: some View {
        VStack(spacing: 20) {
            JarvisMark(size: 88)
            Text("No documents")
                .hudLabel(17, relativeTo: .headline)
                .foregroundStyle(Palette.secondary)
            Button {
                model.importing = true
            } label: {
                ProminentLabel(text: "Import PDF")
                    .frame(width: 200)
            }
            .buttonStyle(.glassProminent)
            .tint(Palette.cyan)
            .controlSize(.large)
            if DocumentScanner.isAvailable {
                Button(action: scan) {
                    Text("Scan")
                        .hudLabel(16, bold: true, relativeTo: .headline)
                        .foregroundStyle(Palette.text)
                        .frame(maxWidth: .infinity)
                        .frame(minHeight: 30)
                        .frame(width: 200)
                }
                .buttonStyle(.glass)
                .controlSize(.large)
            }
        }
        .frame(maxWidth: .infinity)
        .padding(.top, 80)
    }
}
