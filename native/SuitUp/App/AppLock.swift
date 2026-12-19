// Optional Face ID / Touch ID lock. Always locks at launch; after that, locks when the app has been away (in the
// background, hidden, or behind the Mac's locked screen) for at least the "Lock after" time. Unlocks with biometrics
// or the passcode. While the lock is on, a cover hides the window whenever it is off screen and, on iPhone and iPad,
// while inactive, so the app switcher snapshot never shows a document.
import LocalAuthentication
import Observation
import SwiftUI
#if os(macOS)
import AppKit
#endif

/// How long the app may be away before it locks. Raw values are seconds, stored under AppLock.graceKey.
enum LockGrace: Int, CaseIterable, Identifiable, Sendable {
    case immediately = 0
    case oneMinute = 60
    case fiveMinutes = 300
    case fifteenMinutes = 900

    var id: Int { rawValue }

    var title: String {
        switch self {
        case .immediately: "Immediately"
        case .oneMinute: "1 min"
        case .fiveMinutes: "5 min"
        case .fifteenMinutes: "15 min"
        }
    }
}

@MainActor
@Observable
final class AppLock {
    nonisolated static let enabledKey = "lockEnabled"
    nonisolated static let graceKey = "lockGrace"

    /// Why the app is off screen. It is back only when every reason has cleared (hidden, then the screen locked and
    /// unlocked: still hidden).
    private enum AwayReason: Hashable {
        case background
        case hidden
        case screenLocked
        case asleep
        case otherUser
    }

    private(set) var locked: Bool
    /// Off screen with the lock on and unlocked. Keeps the cover up until the return has been checked.
    private(set) var away = false
    /// Kept alive while a prompt is up; nil otherwise.
    @ObservationIgnored private var context: LAContext?
    /// Prompt on the next activation (launch, or return from the background). Cancelling leaves the Unlock button.
    @ObservationIgnored private var promptOnActive: Bool
    @ObservationIgnored private var reasons: Set<AwayReason> = []
    /// When the app went away. ContinuousClock is monotonic and keeps counting while the device sleeps, so changing
    /// the date and time in Settings can't shorten the time away.
    @ObservationIgnored private var awaySince: ContinuousClock.Instant?
    @ObservationIgnored private var observers: [any NSObjectProtocol] = []

    private var enabled: Bool { !SelfTest.isOn && UserDefaults.standard.bool(forKey: Self.enabledKey) }

    private var grace: LockGrace {
        LockGrace(rawValue: UserDefaults.standard.integer(forKey: Self.graceKey)) ?? .immediately
    }

    init() {
        // Off in the self-test (as `enabled` is): no lock screen or Face ID prompt over a build's test run.
        let enabled = !SelfTest.isOn && UserDefaults.standard.bool(forKey: Self.enabledKey)
        locked = enabled
        promptOnActive = enabled
        #if os(macOS)
        observeMac()
        #endif
    }

    func scenePhase(_ phase: ScenePhase) {
        switch phase {
        case .background:
            leave(.background)
        case .active:
            arrive(.background)
            promptIfNeeded()
        default:
            break
        }
    }

    /// The privacy cover, shown while the lock is on and unlocked (the lock screen covers otherwise): whenever the app
    /// is away, and on iPhone and iPad also while inactive (app switcher, Control Center), so no snapshot shows a document.
    func coversContent(_ phase: ScenePhase) -> Bool {
        guard enabled, !locked else { return false }
        #if os(iOS)
        return away || phase != .active
        #else
        return away || phase == .background
        #endif
    }

    /// The owner is plainly at the app (it became active, or the cover was clicked): clear every away reason, lock if
    /// it was away long enough, and prompt.
    func resume() {
        arrive(nil)
        promptIfNeeded()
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

    private func leave(_ reason: AwayReason) {
        reasons.insert(reason)
        guard enabled, !locked else { return }
        away = true
        if awaySince == nil { awaySince = ContinuousClock.now }
        if grace == .immediately { lockNow() }
    }

    /// One reason cleared, or all of them (nil). Once none is left, locks if the app was away at least the grace period.
    private func arrive(_ reason: AwayReason?) {
        if let reason { reasons.remove(reason) } else { reasons.removeAll() }
        guard reasons.isEmpty else { return }
        defer { if away { away = false } }
        guard let since = awaySince else { return }
        awaySince = nil
        if enabled, !locked, since.duration(to: ContinuousClock.now) >= .seconds(grace.rawValue) { lockNow() }
    }

    private func lockNow() {
        locked = true
        promptOnActive = true
        awaySince = nil
        #if os(iOS)
        // The system presents a share sheet or print dialog above the lock screen; nothing may be sent from behind it.
        Exporter.dismissForLock()
        #endif
    }

    /// The system prompt itself makes the app inactive and active again; only the first activation prompts.
    private func promptIfNeeded() {
        guard locked, promptOnActive else { return }
        promptOnActive = false
        unlock()
    }

    #if os(macOS)
    /// Hidden (⌘H), the screen locked, asleep, or switched to another user. scenePhase covers minimised windows.
    private func observeMac() {
        let app = NotificationCenter.default
        let workspace = NSWorkspace.shared.notificationCenter
        let screen = DistributedNotificationCenter.default()
        observe(app, NSApplication.didHideNotification) { $0.leave(.hidden) }
        observe(app, NSApplication.didUnhideNotification) { $0.arrive(.hidden) }
        observe(app, NSApplication.didBecomeActiveNotification) { $0.resume() }
        observe(screen, Notification.Name("com.apple.screenIsLocked")) { $0.leave(.screenLocked) }
        observe(screen, Notification.Name("com.apple.screenIsUnlocked")) { $0.returned(from: .screenLocked) }
        observe(workspace, NSWorkspace.willSleepNotification) { $0.leave(.asleep) }
        // Waking may still show the login window; the prompt waits for the screen to unlock or the app to come forward.
        observe(workspace, NSWorkspace.didWakeNotification) { $0.arrive(.asleep) }
        observe(workspace, NSWorkspace.sessionDidResignActiveNotification) { $0.leave(.otherUser) }
        observe(workspace, NSWorkspace.sessionDidBecomeActiveNotification) { $0.returned(from: .otherUser) }
    }

    private func returned(from reason: AwayReason) {
        arrive(reason)
        if NSApp.isActive { promptIfNeeded() }
    }

    private func observe(_ center: NotificationCenter, _ name: Notification.Name, _ action: @escaping @MainActor @Sendable (AppLock) -> Void) {
        let token = center.addObserver(forName: name, object: nil, queue: .main) { [weak self] _ in
            MainActor.assumeIsolated {
                guard let self else { return }
                action(self)
            }
        }
        observers.append(token)
    }
    #endif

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
