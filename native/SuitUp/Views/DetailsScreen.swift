// Details: the saved profile Auto-fill draws from. Edits go to the page as you type.
import SwiftUI
#if os(iOS)
import UIKit
#endif

struct DetailsScreen: View {
    var body: some View {
        DetailsForm(showsTitle: true)
            .background { HUDBackground() }
    }
}

/// The profile form. Also shown inside the Auto-fill sheet, without the title.
struct DetailsForm: View {
    @Environment(AppModel.self) private var model
    let showsTitle: Bool
    @State private var draft = Profile()

    var body: some View {
        Form {
            if showsTitle {
                Section {
                    ScreenTitle("Details")
                }
                .listRowBackground(Color.clear)
                .listRowInsets(EdgeInsets())
            }
            Section {
                DetailField(label: "Full name", text: $draft.fullName, kind: .name)
                DetailField(label: "Company", text: $draft.company, kind: .organization)
                DetailField(label: "Title", text: $draft.title, kind: .jobTitle)
                DetailField(label: "Email", text: $draft.email, kind: .email)
                DetailField(label: "Phone", text: $draft.phone, kind: .phone)
            } header: {
                SectionLabel("Identity")
            }
            .listRowBackground(Palette.card)
            Section {
                DetailField(label: "Street", text: $draft.street, kind: .street)
                DetailField(label: "City", text: $draft.city, kind: .city)
                DetailField(label: "State", text: $draft.state, kind: .state)
                DetailField(label: "ZIP", text: $draft.zip, kind: .zip)
            } header: {
                SectionLabel("Address")
            }
            .listRowBackground(Palette.card)
            Section {
                Picker("Date style", selection: $draft.dateFormat) {
                    ForEach(DateStyle.allCases) { style in
                        Text(style.sample).tag(style.rawValue)
                    }
                }
            } header: {
                SectionLabel("Dates")
            } footer: {
                Text(inCloud ? "Saved on this device and in iCloud." : "Saved on this device.")
                    .foregroundStyle(Palette.secondary)
            }
            .listRowBackground(Palette.card)
        }
        .formStyle(.grouped)
        .scrollContentBackground(.hidden)
        .foregroundStyle(Palette.text)
        .onAppear { draft = model.profile }
        .onChange(of: model.profile) { _, profile in
            if profile != draft { draft = profile }
        }
        .onChange(of: draft) { _, next in
            model.setProfile(next)
        }
    }

    /// iCloud sync is on and working, so the details also go to the owner's other devices.
    private var inCloud: Bool {
        model.cloud.status == .syncing || model.cloud.status == .synced
    }
}

private enum DateStyle: String, CaseIterable, Identifiable {
    case long
    case us
    case iso

    var id: String { rawValue }

    /// Today's date in this style, matching formatDate in src/engine/profile.ts.
    var sample: String {
        let now = Date()
        switch self {
        case .long:
            return now.formatted(.dateTime.month(.wide).day().year().locale(Locale(identifier: "en_US")))
        case .us:
            return Self.format("MM/dd/yyyy", now)
        case .iso:
            return Self.format("yyyy-MM-dd", now)
        }
    }

    private static func format(_ pattern: String, _ date: Date) -> String {
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.dateFormat = pattern
        return formatter.string(from: date)
    }
}

private struct DetailField: View {
    enum Kind {
        case name, organization, jobTitle, email, phone, street, city, state, zip
    }

    let label: String
    @Binding var text: String
    let kind: Kind

    var body: some View {
        LabeledContent {
            TextField(label, text: $text, prompt: Text(""))
                .multilineTextAlignment(.trailing)
                .autocorrectionDisabled()
                #if os(iOS)
                .textContentType(contentType)
                .keyboardType(keyboard)
                .textInputAutocapitalization(capitalization)
                #endif
        } label: {
            Text(label)
                .foregroundStyle(Palette.secondary)
        }
    }

    #if os(iOS)
    private var contentType: UITextContentType {
        switch kind {
        case .name: .name
        case .organization: .organizationName
        case .jobTitle: .jobTitle
        case .email: .emailAddress
        case .phone: .telephoneNumber
        case .street: .streetAddressLine1
        case .city: .addressCity
        case .state: .addressState
        case .zip: .postalCode
        }
    }

    private var keyboard: UIKeyboardType {
        switch kind {
        case .email: .emailAddress
        case .phone: .phonePad
        case .zip: .numbersAndPunctuation
        default: .default
        }
    }

    private var capitalization: TextInputAutocapitalization {
        switch kind {
        case .email: .never
        case .state, .zip: .characters
        default: .words
        }
    }
    #endif
}
