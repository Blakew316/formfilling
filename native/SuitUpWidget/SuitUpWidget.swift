// The Home Screen and Lock Screen widget: the document being filled ("Rental Application · 12 left"), which a tap
// reopens, and Scan. The app keeps the document in the app group (SuitUp/Platform/WidgetShelf.swift). Built only by
// project-widget.yml.
import SwiftUI
import WidgetKit

private let group = "group.com.blakew316.suitup"
private let cyan = Color(red: 0, green: 0.9, blue: 1)
private let ink = Color(red: 0.87, green: 0.97, blue: 1)
private let dim = Color(red: 0.5, green: 0.84, blue: 0.91)
private let night = Color(red: 0.008, green: 0.04, blue: 0.063)

struct Next: Codable {
    let id: String
    let title: String
    let left: Int
}

struct NextEntry: TimelineEntry {
    let date: Date
    let next: Next?
}

struct NextProvider: TimelineProvider {
    func placeholder(in context: Context) -> NextEntry {
        NextEntry(date: .now, next: Next(id: "", title: "Rental Application", left: 12))
    }

    func getSnapshot(in context: Context, completion: @escaping (NextEntry) -> Void) {
        completion(context.isPreview ? placeholder(in: context) : current())
    }

    func getTimeline(in context: Context, completion: @escaping (Timeline<NextEntry>) -> Void) {
        // The app reloads the widget whenever the document to continue changes.
        completion(Timeline(entries: [current()], policy: .never))
    }

    private func current() -> NextEntry {
        let data = UserDefaults(suiteName: group)?.data(forKey: "next")
        let next = data.flatMap { try? JSONDecoder().decode(Next?.self, from: $0) } ?? nil
        return NextEntry(date: .now, next: next)
    }
}

struct NextView: View {
    let entry: NextEntry
    @Environment(\.widgetFamily) private var family

    var body: some View {
        Group {
            switch family {
            case .accessoryRectangular:
                VStack(alignment: .leading, spacing: 1) {
                    Text(entry.next == nil ? "Suit Up" : "Continue").font(.caption2.weight(.semibold))
                    Text(entry.next?.title ?? "Nothing left to fill").font(.headline).lineLimit(1)
                    if let next = entry.next { Text("\(next.left) left").font(.caption) }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
            case .systemMedium:
                HStack(alignment: .bottom, spacing: 12) {
                    summary
                    Link(destination: URL(string: "suitup://scan")!) {
                        Label("Scan", systemImage: "doc.viewfinder")
                            .font(.system(.subheadline, design: .rounded).weight(.bold))
                            .foregroundStyle(night)
                            .padding(.horizontal, 14)
                            .padding(.vertical, 9)
                            .background(cyan, in: Capsule())
                    }
                }
            default:
                summary
            }
        }
        .widgetURL(URL(string: entry.next.map { "suitup://open/\($0.id)" } ?? "suitup://"))
        .containerBackground(for: .widget) { night }
    }

    private var summary: some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(entry.next == nil ? "SUIT UP" : "CONTINUE")
                .font(.system(.caption2, design: .rounded).weight(.bold))
                .tracking(1.5)
                .foregroundStyle(cyan)
            Text(entry.next?.title ?? "Nothing left to fill")
                .font(.system(.headline, design: .rounded))
                .foregroundStyle(ink)
                .lineLimit(2)
            Spacer(minLength: 0)
            if let next = entry.next {
                Text("\(next.left) left")
                    .font(.system(.title2, design: .rounded).weight(.bold))
                    .foregroundStyle(cyan)
                    .contentTransition(.numericText())
            } else {
                Text("Tap to open")
                    .font(.system(.caption, design: .rounded))
                    .foregroundStyle(dim)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}

struct ContinueWidget: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: "Continue", provider: NextProvider()) { entry in
            NextView(entry: entry)
        }
        .configurationDisplayName("Continue")
        .description("The document you are filling, and Scan.")
        .supportedFamilies([.systemSmall, .systemMedium, .accessoryRectangular])
    }
}

@main
struct SuitUpWidgets: WidgetBundle {
    var body: some Widget {
        ContinueWidget()
    }
}
