// Documents: the newest document with blanks left as a Continue card, then every PDF opened so far, newest first, one
// row each with a dial for where it stands (blanks left, filled, signed), under All · To finish · Signed.
// Tap to reopen; long-press for Share, Print, Fill from CSV (Batch) and Delete. Sent (links out for signature), Verify a
// copy and Scan (iPhone and iPad with a camera) sit by the title; Scan also sits by Import PDF when the library is empty.
import SwiftUI

struct LibraryView: View {
    @Environment(AppModel.self) private var model
    @Environment(UpdateCheck.self) private var updates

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
                    Shelves(docs: model.docs)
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

/// Which documents the rows show.
private enum Shelf: CaseIterable, Identifiable {
    case all
    case toFinish
    case signed

    var id: Self { self }

    var title: String {
        switch self {
        case .all: "All"
        case .toFinish: "To finish"
        case .signed: "Signed"
        }
    }

    func holds(_ doc: DocSummary) -> Bool {
        switch self {
        case .all: return true
        case .toFinish: return doc.blanksLeft > 0
        case .signed: return doc.signed
        }
    }

    /// How many documents each shelf holds.
    static func counts(_ docs: [DocSummary]) -> [Shelf: Int] {
        var counts: [Shelf: Int] = [:]
        for kind in allCases {
            counts[kind] = docs.filter(kind.holds).count
        }
        return counts
    }
}

/// Where a document stands.
private enum Standing {
    case signed
    /// Some of the person's blanks are still empty.
    case left(Int)
    /// None is left and something is placed.
    case filled
    /// Not counted yet, or nothing to fill and nothing placed.
    case unknown

    /// Under the row's dial; nil shows no dial.
    var caption: String? {
        switch self {
        case .signed: return "Signed"
        case .left: return "Left"
        case .filled: return "Filled"
        case .unknown: return nil
        }
    }

    /// For VoiceOver, after the title.
    var spoken: String? {
        switch self {
        case .signed: return "signed"
        case .left(let count): return "\(count) left"
        case .filled: return "filled"
        case .unknown: return nil
        }
    }
}

private extension DocSummary {
    /// The name shown or the file's name holds what was typed, ignoring case and accents.
    func matches(_ needle: String) -> Bool {
        title.localizedStandardContains(needle) || name.localizedStandardContains(needle)
    }

    /// The person's blanks still empty: 0 once signed, and before the page has counted them.
    var blanksLeft: Int {
        guard !signed, let count = left else { return 0 }
        return max(count, 0)
    }

    var standing: Standing {
        if signed { return .signed }
        guard let count = left else { return .unknown }
        if count > 0 { return .left(count) }
        return filled > 0 ? .filled : .unknown
    }

    /// How far along: what is placed over what is placed plus the blanks left; full once none is left.
    var progress: Double {
        let remaining = blanksLeft
        guard remaining > 0 else { return 1 }
        return Double(filled) / Double(filled + remaining)
    }

    /// "3 pages · 9:41 AM" today, "3 pages · Dec 19" before.
    var readout: String {
        let count = pages == 1 ? "1 page" : "\(pages) pages"
        let when = Calendar.current.isDateInToday(updated)
            ? updated.formatted(date: .omitted, time: .shortened)
            : updated.formatted(.dateTime.month(.abbreviated).day())
        return "\(count) · \(when)"
    }
}

/// The library once it holds something: Continue, the shelves and the rows.
private struct Shelves: View {
    let docs: [DocSummary]
    @State private var shelf = Shelf.all
    @State private var query = ""
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    /// One column of rows on a phone, more where they fit.
    private let columns = [GridItem(.adaptive(minimum: 300, maximum: 520), spacing: 12, alignment: .top)]

    var body: some View {
        let counts = Shelf.counts(docs)
        // A shelf emptied while picked (its last document deleted or signed) shows All instead.
        let current = counts[shelf, default: 0] > 0 ? shelf : Shelf.all
        let sorted = counts[.toFinish, default: 0] > 0 || counts[.signed, default: 0] > 0
        let needle = query.trimmingCharacters(in: .whitespacesAndNewlines)
        let shown = docs.filter { current.holds($0) && (needle.isEmpty || $0.matches(needle)) }
        VStack(alignment: .leading, spacing: 14) {
            if needle.isEmpty, let next = docs.first(where: { $0.blanksLeft > 0 }) {
                ContinueCard(doc: next)
            }
            if docs.count > 3 {
                SearchField(text: $query)
            }
            if docs.count > 1 && sorted {
                ShelfBar(current: current, counts: counts) { shelf = $0 }
            }
            if shown.isEmpty && !needle.isEmpty {
                Text("No document matches “\(needle)”")
                    .font(.subheadline)
                    .foregroundStyle(Palette.secondary)
                    .padding(.vertical, 8)
            }
            LazyVGrid(columns: columns, alignment: .leading, spacing: 10) {
                ForEach(shown) { doc in
                    DocumentRow(doc: doc)
                }
            }
        }
        .animation(reduceMotion ? nil : .snappy(duration: 0.28), value: current)
    }
}

/// Finds documents by name as it is typed, on any shelf.
private struct SearchField: View {
    @Binding var text: String

    var body: some View {
        HStack(spacing: 8) {
            Image(systemName: "magnifyingglass")
                .foregroundStyle(Palette.secondary)
                .accessibilityHidden(true)
            TextField("Search", text: $text)
                .textFieldStyle(.plain)
                .autocorrectionDisabled()
                .submitLabel(.search)
                #if os(iOS)
                .textInputAutocapitalization(.never)
                #endif
            if !text.isEmpty {
                Button {
                    text = ""
                } label: {
                    Image(systemName: "xmark.circle.fill")
                        .foregroundStyle(Palette.secondary)
                        .frame(width: 30, height: 30)
                        .contentShape(Circle())
                }
                .buttonStyle(.plain)
                .accessibilityLabel("Clear search")
            }
        }
        .foregroundStyle(Palette.text)
        .padding(.leading, 14)
        .padding(.trailing, 6)
        .frame(height: 40)
        .hudGlass(Capsule(), interactive: false)
    }
}

/// All · To finish · Signed with their counts; the one shown is lit like the tab bar's pill. Empty shelves are left out.
private struct ShelfBar: View {
    let current: Shelf
    let counts: [Shelf: Int]
    let select: (Shelf) -> Void
    @Namespace private var pill

    var body: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 8) {
                ForEach(Shelf.allCases) { shelf in
                    let count = counts[shelf, default: 0]
                    if count > 0 {
                        ShelfChip(title: shelf.title, count: count, selected: shelf == current, pill: pill) {
                            select(shelf)
                        }
                    }
                }
            }
        }
        .scrollClipDisabled()
    }
}

/// One shelf: its name and count in a 34-point capsule inside a 44-point hit area.
private struct ShelfChip: View {
    let title: String
    let count: Int
    let selected: Bool
    let pill: Namespace.ID
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            HStack(spacing: 6) {
                Text(title)
                    .hudLabel(12, bold: true, relativeTo: .footnote)
                    .foregroundStyle(selected ? Palette.text : Palette.secondary)
                Text(verbatim: "\(count)")
                    .font(.hud(14, bold: true, relativeTo: .footnote))
                    .foregroundStyle(Palette.accent)
            }
            .padding(.horizontal, 14)
            .padding(.vertical, 6)
            .frame(minHeight: 34)
            .background {
                if selected {
                    BarPill().matchedGeometryEffect(id: "shelf", in: pill)
                } else {
                    Capsule().strokeBorder(Palette.rim, lineWidth: 1)
                }
            }
            .frame(minHeight: 44)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(Text(verbatim: "\(title), \(count)"))
        .accessibilityAddTraits(selected ? .isSelected : [])
    }
}

/// The newest document with blanks left, above the rows: one tap carries on filling it.
private struct ContinueCard: View {
    @Environment(AppModel.self) private var model
    let doc: DocSummary

    /// Concentric with the thumbnail: card radius = thumbnail radius + padding.
    private var shape: RoundedRectangle { RoundedRectangle(cornerRadius: 22, style: .continuous) }

    var body: some View {
        Button {
            model.openSaved(doc.id)
        } label: {
            HStack(spacing: 14) {
                Thumbnail(dataURL: doc.thumb, corner: 8)
                    .frame(width: 60)
                VStack(alignment: .leading, spacing: 6) {
                    Text("Continue")
                        .hudLabel(12, bold: true, relativeTo: .caption)
                        .foregroundStyle(Palette.accent)
                    Text(doc.title)
                        .font(.hud(19, bold: true, relativeTo: .headline))
                        .foregroundStyle(Palette.text)
                        .lineLimit(2)
                        .multilineTextAlignment(.leading)
                    ProgressLine(value: doc.progress)
                        .padding(.vertical, 2)
                    Text(verbatim: "\(doc.blanksLeft) left · \(doc.readout)")
                        .font(.caption)
                        .foregroundStyle(Palette.secondary)
                        .lineLimit(1)
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                Image(systemName: "arrow.right")
                    .font(.system(size: 17, weight: .bold))
                    .foregroundStyle(Palette.onCyan)
                    .frame(width: 44, height: 44)
                    .background(Palette.cyan, in: Circle())
                    .shadow(color: Palette.cyan.opacity(0.45), radius: 8)
            }
            .padding(14)
            .background {
                shape
                    .fill(
                        LinearGradient(
                            colors: [Palette.accent.opacity(0.24), Palette.card],
                            startPoint: .topLeading,
                            endPoint: .bottomTrailing
                        )
                    )
                    .shadow(color: Palette.accent.opacity(0.22), radius: 16)
            }
            .overlay { shape.strokeBorder(Palette.accent.opacity(0.55), lineWidth: 1) }
            .contentShape(shape)
        }
        .buttonStyle(.plain)
        .accessibilityLabel(Text(verbatim: "Continue \(doc.title), \(doc.blanksLeft) left"))
    }
}

/// A thin cyan bar `value` of the way along, glowing like the dials.
private struct ProgressLine: View {
    let value: Double

    var body: some View {
        Capsule()
            .fill(Palette.accent.opacity(0.18))
            .frame(height: 4)
            .overlay(alignment: .leading) {
                GeometryReader { proxy in
                    Capsule()
                        .fill(Palette.accent)
                        .frame(width: proxy.size.width * CGFloat(min(max(value, 0), 1)))
                        .shadow(color: Palette.accent.opacity(0.6), radius: 3)
                }
            }
            .accessibilityHidden(true)
    }
}

/// One document: its first page, title, pages and when it last changed, and a dial for where it stands.
private struct DocumentRow: View {
    @Environment(AppModel.self) private var model
    let doc: DocSummary
    @State private var confirmDelete = false

    /// Concentric with the thumbnail: row radius = thumbnail radius + padding.
    private var shape: RoundedRectangle { RoundedRectangle(cornerRadius: 16, style: .continuous) }

    var body: some View {
        Button {
            model.openSaved(doc.id)
        } label: {
            HStack(spacing: 12) {
                Thumbnail(dataURL: doc.thumb, corner: 6)
                    .frame(width: 52)
                VStack(alignment: .leading, spacing: 4) {
                    Text(doc.title)
                        .font(.hud(16, relativeTo: .subheadline))
                        .tracking(0.3)
                        .foregroundStyle(Palette.text)
                        .lineLimit(2)
                        .multilineTextAlignment(.leading)
                    Text(doc.readout)
                        .font(.caption)
                        .foregroundStyle(Palette.secondary)
                        .lineLimit(1)
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                StatusDial(standing: doc.standing, progress: doc.progress)
            }
            .padding(10)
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
        .accessibilityLabel(Text(verbatim: spoken))
    }

    private var spoken: String {
        [doc.title, doc.standing.spoken, doc.readout].compactMap { $0 }.joined(separator: ", ")
    }
}

/// The end of a row: a ring that fills as the blanks are answered, with the number left inside; a check once none is
/// left; the signature mark once signed. Nothing until the page has counted the blanks.
private struct StatusDial: View {
    let standing: Standing
    let progress: Double

    var body: some View {
        if let caption = standing.caption {
            VStack(spacing: 3) {
                ZStack {
                    Circle()
                        .stroke(Palette.accent.opacity(0.18), lineWidth: 3)
                    Circle()
                        .trim(from: 0, to: CGFloat(min(max(progress, 0), 1)))
                        .stroke(Palette.accent, style: StrokeStyle(lineWidth: 3, lineCap: .round))
                        .rotationEffect(.degrees(-90))
                        .shadow(color: Palette.accent.opacity(0.6), radius: 3)
                    mark
                }
                .frame(width: 40, height: 40)
                Text(caption)
                    .hudLabel(10, bold: true, relativeTo: .caption2)
                    .foregroundStyle(Palette.secondary)
                    .lineLimit(1)
            }
            .frame(minWidth: 48)
            .accessibilityHidden(true)
        }
    }

    @ViewBuilder private var mark: some View {
        switch standing {
        case .signed:
            Image(systemName: "signature")
                .font(.system(size: 15, weight: .semibold))
                .foregroundStyle(Palette.accent)
        case .filled:
            Image(systemName: "checkmark")
                .font(.system(size: 15, weight: .bold))
                .foregroundStyle(Palette.accent)
        case .left(let count):
            Text(verbatim: "\(count)")
                .font(.hud(16, bold: true, relativeTo: .subheadline))
                .foregroundStyle(Palette.text)
                .lineLimit(1)
                .minimumScaleFactor(0.5)
                .padding(.horizontal, 5)
        case .unknown:
            EmptyView()
        }
    }
}

private struct Thumbnail: View {
    let dataURL: String?
    var corner: CGFloat = 10
    @State private var image: Image?

    var body: some View {
        let shape = RoundedRectangle(cornerRadius: corner, style: .continuous)
        Color.clear
            .aspectRatio(0.78, contentMode: .fit)
            .overlay {
                if let image {
                    image.resizable().scaledToFill()
                } else {
                    Image(systemName: "doc.text")
                        .font(.title3)
                        .foregroundStyle(Palette.secondary)
                }
            }
            .background(Palette.panel)
            .clipShape(shape)
            .overlay { shape.strokeBorder(Palette.rim, lineWidth: 0.5) }
            .task(id: dataURL) {
                image = dataURL.flatMap(imageFromDataURL)
            }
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
