// Settings: appearance (System / Light / Dark), the Face ID / Touch ID lock, and clearing saved details.
import SwiftUI

struct SettingsScreen: View {
    @Environment(AppModel.self) private var model
    @AppStorage("appearance") private var appearance = Appearance.dark
    @AppStorage(AppLock.enabledKey) private var lockEnabled = false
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
            } header: {
                SectionLabel("Security")
            } footer: {
                Text("Locks when the app goes to the background.")
                    .foregroundStyle(Palette.secondary)
            }
            .listRowBackground(Palette.card)

            Section {
                Button("Clear details and signatures", role: .destructive) {
                    confirmClear = true
                }
            } header: {
                SectionLabel("Data")
            } footer: {
                Text("Documents stay. They are stored on this device only.")
                    .foregroundStyle(Palette.secondary)
            }
            .listRowBackground(Palette.card)

            Section {
                LabeledContent("Version", value: version)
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
    }

    private var version: String {
        let info = Bundle.main.infoDictionary
        let short = info?["CFBundleShortVersionString"] as? String ?? "1.0"
        let build = info?["CFBundleVersion"] as? String ?? "1"
        return "\(short) (\(build))"
    }
}
