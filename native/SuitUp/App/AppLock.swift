// Optional Face ID / Touch ID lock. Locks when the app goes to the background; unlocks with biometrics or the passcode.
import LocalAuthentication
import Observation
import SwiftUI

@MainActor
@Observable
final class AppLock {
    nonisolated static let enabledKey = "lockEnabled"

    private(set) var locked: Bool
    /// Kept alive while a prompt is up; nil otherwise.
    @ObservationIgnored private var context: LAContext?
    /// Prompt on the next activation (launch, or return from the background). Cancelling leaves the Unlock button.
    @ObservationIgnored private var promptOnActive: Bool

    private var enabled: Bool { UserDefaults.standard.bool(forKey: Self.enabledKey) }

    init() {
        let enabled = UserDefaults.standard.bool(forKey: Self.enabledKey)
        locked = enabled
        promptOnActive = enabled
    }

    func scenePhase(_ phase: ScenePhase) {
        switch phase {
        case .background:
            if enabled {
                locked = true
                promptOnActive = true
            }
        case .active:
            // The system prompt itself makes the app inactive and active again; only the first activation prompts.
            if locked, promptOnActive {
                promptOnActive = false
                unlock()
            }
        default:
            break
        }
    }

    /// iOS shows a cover while inactive (app switcher) so the snapshot never shows a document.
    func coversContent(_ phase: ScenePhase) -> Bool {
        #if os(iOS)
        return enabled && phase != .active
        #else
        return false
        #endif
    }

    func unlock() {
        guard locked, context == nil else { return }
        let context = LAContext()
        var error: NSError?
        guard context.canEvaluatePolicy(.deviceOwnerAuthentication, error: &error) else {
            // No passcode set: there is nothing to unlock with, so do not trap the owner out of the app.
            locked = false
            return
        }
        self.context = context
        // The reply arrives on a private queue; the explicit @Sendable keeps the closure from inheriting main-actor isolation.
        context.evaluatePolicy(.deviceOwnerAuthentication, localizedReason: "Unlock Suit Up") { @Sendable success, _ in
            Task { @MainActor in self.finish(success) }
        }
    }

    private func finish(_ success: Bool) {
        context = nil
        if success { locked = false }
    }

    static var methodName: String {
        let context = LAContext()
        _ = context.canEvaluatePolicy(.deviceOwnerAuthenticationWithBiometrics, error: nil)
        switch context.biometryType {
        case .faceID: return "Face ID"
        case .touchID: return "Touch ID"
        case .opticID: return "Optic ID"
        default: return "Passcode"
        }
    }
}
