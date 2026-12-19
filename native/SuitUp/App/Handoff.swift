// Handoff between iPhone, iPad and Mac. While a document is open, the window advertises an NSUserActivity with its
// library id and name. Continuing it on another device opens the same document there, or, while iCloud sync is
// still bringing it, says so and opens it when it arrives (AppModel.openWhenAvailable).
import SwiftUI

enum Handoff {
    /// Also listed under NSUserActivityTypes in Config/Info.plist.
    static let documentType = "com.blakew316.suitup.document"

    private static let idKey = "id"
    private static let nameKey = "name"

    /// Fills in the activity for the open document (DocStatus id is the library id).
    static func describe(_ activity: NSUserActivity, doc: DocStatus?) {
        guard let doc else { return }
        activity.title = doc.title
        activity.isEligibleForHandoff = true
        activity.targetContentIdentifier = doc.id
        activity.addUserInfoEntries(from: [idKey: doc.id, nameKey: doc.title])
        activity.requiredUserInfoKeys = [idKey, nameKey]
    }

    /// The library id a continued activity carries.
    static func documentID(in activity: NSUserActivity) -> String? {
        guard activity.activityType == documentType,
              let id = activity.userInfo?[idKey] as? String,
              !id.isEmpty
        else { return nil }
        return id
    }
}

extension View {
    /// Advertises the open document for Handoff and opens one handed off from another device.
    func documentHandoff() -> some View {
        modifier(DocumentHandoff())
    }
}

private struct DocumentHandoff: ViewModifier {
    @Environment(AppModel.self) private var model

    func body(content: Content) -> some View {
        let open = model.doc
        content
            .userActivity(Handoff.documentType, isActive: open != nil) { activity in
                Handoff.describe(activity, doc: open)
            }
            .onContinueUserActivity(Handoff.documentType) { activity in
                guard let id = Handoff.documentID(in: activity) else { return }
                model.openWhenAvailable(id)
            }
    }
}
