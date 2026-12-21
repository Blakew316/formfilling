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
    @State private var scanningLicense = false

    var body: some View {
        Form {
            if showsTitle {
                Section {
                    ScreenTitle("Details")
                }
                .listRowBackground(Color.clear)
                .listRowInsets(EdgeInsets())
            }
            if LicenseScanner.isAvailable {
                Section {
                    Button {
                        scanningLicense = true
                    } label: {
                        Label("Scan driver license", systemImage: "person.text.rectangle")
                            .foregroundStyle(Palette.cyan)
                    }
                }
                .listRowBackground(Palette.card)
            }
            ForEach(DetailCatalog.parts) { part in
                Section {
                    ForEach(part.items) { item in
                        DetailField(label: item.label, text: binding(item.key), kind: item.kind)
                    }
                } header: {
                    SectionLabel(part.title)
                }
                .listRowBackground(Palette.card)
            }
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
        #if os(iOS)
        .fullScreenCover(isPresented: $scanningLicense) {
            LicenseScanSheet { license in
                var next = draft
                let changed = next.fill(from: license)
                draft = next
                model.show(changed == 0 ? "Nothing new on the license" : changed == 1 ? "Filled 1 detail from the license" : "Filled \(changed) details from the license")
            }
        }
        #endif
    }

    /// One saved detail, by its key.
    private func binding(_ key: String) -> Binding<String> {
        $draft[dynamicMember: \Profile.[key]]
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

/// How a detail is typed. The signer's own name, work and home address let iOS offer what it knows;
/// anyone else's (an emergency contact, a landlord) and other places get the keyboard only.
private enum DetailKind: Sendable {
    case name, organization, jobTitle, email, phone, street, unit, city, state, zip
    case words, characters, digits, date, phoneNumber, emailAddress
}

/// The saved details by section, as DETAIL_SECTIONS in src/engine/details.ts lists them (same keys and order).
private enum DetailCatalog {
    struct Item: Identifiable, Sendable {
        let key: String
        let label: String
        let kind: DetailKind
        var id: String { key }
    }

    struct Part: Identifiable, Sendable {
        let title: String
        let items: [Item]
        var id: String { title }
    }

    static let parts: [Part] = [
        Part(title: "Personal", items: [
            Item(key: "fullName", label: "Full name", kind: .name),
            Item(key: "dob", label: "Date of birth", kind: .date),
            Item(key: "ssn", label: "SSN", kind: .digits),
            Item(key: "license", label: "Driver license", kind: .characters),
            Item(key: "licenseState", label: "License state", kind: .characters),
            Item(key: "maritalStatus", label: "Marital status", kind: .words),
            Item(key: "height", label: "Height", kind: .words),
            Item(key: "weight", label: "Weight", kind: .words),
            Item(key: "eyeColor", label: "Eye color", kind: .words),
            Item(key: "hairColor", label: "Hair color", kind: .words),
        ]),
        Part(title: "Contact", items: [
            Item(key: "email", label: "Email", kind: .email),
            Item(key: "phone", label: "Mobile", kind: .phone),
            Item(key: "homePhone", label: "Home phone", kind: .phoneNumber),
        ]),
        Part(title: "Home address", items: [
            Item(key: "street", label: "Street", kind: .street),
            Item(key: "unit", label: "Apt / unit", kind: .unit),
            Item(key: "city", label: "City", kind: .city),
            Item(key: "state", label: "State", kind: .state),
            Item(key: "zip", label: "ZIP", kind: .zip),
            Item(key: "moveIn", label: "Moved in", kind: .date),
            Item(key: "rent", label: "Rent", kind: .digits),
            Item(key: "landlord", label: "Landlord", kind: .words),
            Item(key: "landlordPhone", label: "Landlord phone", kind: .phoneNumber),
            Item(key: "landlordEmail", label: "Landlord email", kind: .emailAddress),
        ]),
        Part(title: "Work", items: [
            Item(key: "company", label: "Company", kind: .organization),
            Item(key: "title", label: "Job title", kind: .jobTitle),
            Item(key: "workPhone", label: "Work phone", kind: .phoneNumber),
            Item(key: "supervisor", label: "Supervisor", kind: .words),
            Item(key: "supervisorPhone", label: "Supervisor phone", kind: .phoneNumber),
            Item(key: "workStart", label: "Start date", kind: .date),
            Item(key: "income", label: "Monthly income", kind: .digits),
        ]),
        Part(title: "Work address", items: [
            Item(key: "workStreet", label: "Street", kind: .words),
            Item(key: "workCity", label: "City", kind: .words),
            Item(key: "workState", label: "State", kind: .characters),
            Item(key: "workZip", label: "ZIP", kind: .digits),
        ]),
        Part(title: "Previous address", items: [
            Item(key: "prevStreet", label: "Street", kind: .words),
            Item(key: "prevUnit", label: "Apt / unit", kind: .words),
            Item(key: "prevCity", label: "City", kind: .words),
            Item(key: "prevState", label: "State", kind: .characters),
            Item(key: "prevZip", label: "ZIP", kind: .digits),
            Item(key: "prevMoveIn", label: "Moved in", kind: .date),
            Item(key: "prevMoveOut", label: "Moved out", kind: .date),
            Item(key: "prevRent", label: "Rent", kind: .digits),
            Item(key: "prevLandlord", label: "Landlord", kind: .words),
            Item(key: "prevLandlordPhone", label: "Landlord phone", kind: .phoneNumber),
        ]),
        Part(title: "Emergency contact", items: [
            Item(key: "emergencyName", label: "Name", kind: .words),
            Item(key: "emergencyRelation", label: "Relationship", kind: .words),
            Item(key: "emergencyPhone", label: "Phone", kind: .phoneNumber),
            Item(key: "emergencyEmail", label: "Email", kind: .emailAddress),
            Item(key: "emergencyAddress", label: "Address", kind: .words),
        ]),
        Part(title: "Vehicle", items: [
            Item(key: "vehicleYear", label: "Year", kind: .digits),
            Item(key: "vehicleColor", label: "Color", kind: .words),
            Item(key: "vehicleMake", label: "Make", kind: .words),
            Item(key: "vehicleModel", label: "Model", kind: .words),
            Item(key: "vehiclePlate", label: "Plate", kind: .characters),
            Item(key: "vehicleState", label: "Plate state", kind: .characters),
        ]),
    ]
}

private struct DetailField: View {
    let label: String
    @Binding var text: String
    let kind: DetailKind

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
    private var contentType: UITextContentType? {
        switch kind {
        case .name: return .name
        case .organization: return .organizationName
        case .jobTitle: return .jobTitle
        case .email: return .emailAddress
        case .phone: return .telephoneNumber
        case .street: return .streetAddressLine1
        case .unit: return .streetAddressLine2
        case .city: return .addressCity
        case .state: return .addressState
        case .zip: return .postalCode
        default: return nil
        }
    }

    private var keyboard: UIKeyboardType {
        switch kind {
        case .email, .emailAddress: return .emailAddress
        case .phone, .phoneNumber: return .phonePad
        case .zip, .digits, .date: return .numbersAndPunctuation
        default: return .default
        }
    }

    private var capitalization: TextInputAutocapitalization {
        switch kind {
        case .email, .emailAddress, .phone, .phoneNumber, .zip, .digits, .date: return .never
        case .state, .characters: return .characters
        default: return .words
        }
    }
    #endif
}
