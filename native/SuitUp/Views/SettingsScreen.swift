// Settings: appearance (System / Light / Dark), the Face ID / Touch ID lock and when it locks, iCloud sync, and
// clearing saved details.
import SwiftUI

struct SettingsScreen: View {
    @Environment(AppModel.self) private var model
    @AppStorage("appearance") private var appearance = Appearance.dark
    @AppStorage(AppLock.enabledKey) private var lockEnabled = false
    @AppStorage(AppLock.graceKey) private var lockGrace = LockGrace.immediately
    @State private var confirmClear = false

    var body: some View {
        Form {
            Section {
                ScreenTitle("Settings")
            }
            .listRowBackground(Color.clear)
            .listRowInsets(EdgeInsets())

            Section {
                Picker("Appearance", selection: $appearance) {
                    ForEach(Appearance.allCases) { option in
                        Text(option.title).tag(option)
                    }
                }
                .pickerStyle(.segmented)
                .labelsHidden()
            } header: {
                SectionLabel("Appearance")
            }
            .listRowBackground(Palette.card)

            Section {
                Toggle("\(AppLock.methodName) lock", isOn: $lockEnabled)
                    .tint(Palette.accent)
                if lockEnabled {
                    Picker("Lock after", selection: $lockGrace) {
                        ForEach(LockGrace.allCases) { option in
                            Text(option.title).tag(option)
                        }
                    }
                }
            } header: {
                SectionLabel("Security")
            } footer: {
                Text(lockFooter)
                    .foregroundStyle(Palette.secondary)
            }
            .listRowBackground(Palette.card)

            Section {
                Toggle(isOn: cloudOn) {
                    Text("iCloud")
                    Text(model.cloud.status.title)
                        .foregroundStyle(Palette.secondary)
                }
                .tint(Palette.accent)
                .disabled(model.cloud.status == .unavailable)
            } header: {
                SectionLabel("Sync")
            } footer: {
                if let reason = model.cloud.unavailableReason {
                    Text(reason)
                        .foregroundStyle(Palette.secondary)
                }
            }
            .listRowBackground(Palette.card)

            Section {
                Button("Clear details and signatures", role: .destructive) {
                    confirmClear = true
                }
            } header: {
                SectionLabel("Data")
            } footer: {
                Text(syncing ? "Documents stay. Clears this device only." : "Documents stay. They are stored on this device only.")
                    .foregroundStyle(Palette.secondary)
            }
            .listRowBackground(Palette.card)

            Section {
                LabeledContent("Version", value: version)
                LabeledContent("Page", value: page)
            }
            .listRowBackground(Palette.card)
        }
        .formStyle(.grouped)
        .scrollContentBackground(.hidden)
        .foregroundStyle(Palette.text)
        .background { HUDBackground() }
        .confirmationDialog("Clear details and signatures?", isPresented: $confirmClear, titleVisibility: .visible) {
            Button("Clear", role: .destructive) { model.clearDetails() }
        }
        .closesOnLock($confirmClear)
    }

    private var cloudOn: Binding<Bool> {
        Binding(
            get: { model.cloud.enabled && model.cloud.status != .unavailable },
            set: { model.cloud.setEnabled($0) }
        )
    }

    private var lockFooter: String {
        #if os(iOS)
        let when = lockGrace == .immediately ? "Locks when you leave the app." : "Locks after \(lockGrace.title) away."
        return "\(when) The app switcher never shows a document."
        #else
        return lockGrace == .immediately
            ? "Locks when the app is hidden or the screen locks."
            : "Locks after \(lockGrace.title) hidden or with the screen locked."
        #endif
    }

    /// Documents and details also live in iCloud.
    private var syncing: Bool {
        model.cloud.status == .syncing || model.cloud.status == .synced
    }

    /// When the page in use was built ("Dec 21, 5:11 PM"). It updates from the website on its own (WebUpdate.swift).
    private var page: String {
        let parser = ISO8601DateFormatter()
        parser.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        guard let built = model.pageBuilt, let date = parser.date(from: built) else { return "Built in" }
        return date.formatted(.dateTime.month(.abbreviated).day().hour().minute())
    }

    private var version: String {
        let info = Bundle.main.infoDictionary
        let short = info?["CFBundleShortVersionString"] as? String ?? "1.0"
        let build = info?["CFBundleVersion"] as? String ?? "1"
        return "\(short) (\(build))"
    }
}
