// Auto-fill sheet: rises from the tool capsule at a short detent, shows what will be filled, and fills on one tap.
// Edit expands it to full height with the Details form.
import SwiftUI

struct AutofillSheet: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    /// Set when the fill button is pressed; the presenter runs Auto-fill once the sheet is dismissed.
    @Binding var fill: Bool
    @State private var detent = PresentationDetent.height(300)
    @State private var editing = false

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            header
                .padding(.horizontal, 20)
                .padding(.top, 20)
                .padding(.bottom, 12)
            if editing {
                DetailsForm(showsTitle: false)
            } else {
                summary
                    .padding(.horizontal, 20)
                Spacer(minLength: 12)
                fillButton
                    .padding(.horizontal, 20)
                    .padding(.bottom, 16)
            }
        }
        .foregroundStyle(Palette.text)
        .controlSize(.regular)
        #if os(macOS)
        .frame(width: 460, height: editing ? 600 : 320)
        #endif
        .presentationDetents([.height(300), .large], selection: $detent)
        .presentationDragIndicator(.visible)
        .onChange(of: detent) { _, next in
            if next != .large { editing = false }
        }
    }

    private var ready: Int { model.doc?.ready ?? 0 }

    private var header: some View {
        HStack(alignment: .firstTextBaseline, spacing: 8) {
            Text("Auto-fill")
                .hudLabel(20, bold: true, relativeTo: .title3)
            Text(ready == 1 ? "1 blank ready" : "\(ready) blanks ready")
                .font(.subheadline)
                .foregroundStyle(Palette.secondary)
            Spacer(minLength: 0)
            Button(editing ? "Done" : "Edit") {
                editing.toggle()
                detent = editing ? .large : .height(300)
            }
            .font(.hud(15, relativeTo: .body))
            .buttonStyle(.glass)
            .controlSize(.regular)
        }
    }

    /// The details Auto-fill will use, one per row.
    private var summary: some View {
        let rows = summaryRows
        return VStack(spacing: 0) {
            if rows.isEmpty {
                Text("No details saved. Tap Edit to add them.")
                    .font(.callout)
                    .foregroundStyle(Palette.secondary)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(.vertical, 12)
            }
            ForEach(Array(rows.prefix(3).enumerated()), id: \.offset) { index, row in
                if index > 0 { Divider().overlay { Palette.rim } }
                HStack {
                    Text(row.label)
                        .foregroundStyle(Palette.secondary)
                    Spacer()
                    Text(row.value)
                        .lineLimit(1)
                        .truncationMode(.middle)
                }
                .font(.body)
                .padding(.vertical, 11)
            }
        }
    }

    private var summaryRows: [(label: String, value: String)] {
        let p = model.profile
        let address = [p.street, [p.city, p.state].filter { !$0.isEmpty }.joined(separator: ", "), p.zip]
            .filter { !$0.isEmpty }
            .joined(separator: " ")
        let all: [(label: String, value: String)] = [
            ("Full name", p.fullName),
            ("Phone", p.phone),
            ("Email", p.email),
            ("Company", p.company),
            ("Address", address),
        ]
        return all.filter { !$0.value.trimmingCharacters(in: .whitespaces).isEmpty }
    }

    private var fillButton: some View {
        let needsSignature = model.doc?.needsSignature == true && model.signature == nil
        return Button {
            fill = true
            dismiss()
        } label: {
            ProminentLabel(text: needsSignature ? "Sign and fill" : ready == 1 ? "Fill 1 blank" : "Fill \(ready) blanks")
        }
        .buttonStyle(.glassProminent)
        .tint(Palette.cyan)
        .controlSize(.large)
        .disabled(ready == 0 && !needsSignature)
    }
}
