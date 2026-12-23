import FamilyControls
import SwiftUI
import UIKit

@main
@MainActor
struct InstagramTaxApp: App {
    @UIApplicationDelegateAdaptor(AppLifecycle.self) private var lifecycle
    @Environment(\.scenePhase) private var scenePhase

    var body: some Scene {
        WindowGroup {
            TrackingView(sync: lifecycle.sync)
                .onChange(of: scenePhase) { _, phase in
                    if phase == .active { lifecycle.sync() }
                }
        }
    }
}

@MainActor
final class AppLifecycle: NSObject, UIApplicationDelegate {
    private var foregroundUploader: MinuteUploader?
    private var extensionHandoff: MinuteUploader?

    func sync() {
        if foregroundUploader == nil {
            foregroundUploader = MinuteUploader(identifier: TrackingStore.appSession)
        }
        foregroundUploader?.flush()
    }

    func application(
        _ application: UIApplication,
        handleEventsForBackgroundURLSession identifier: String,
        completionHandler: @escaping () -> Void
    ) {
        switch identifier {
        case TrackingStore.appSession:
            if let foregroundUploader {
                foregroundUploader.handleCompletion(completionHandler)
            } else {
                foregroundUploader = MinuteUploader(identifier: identifier, completion: completionHandler)
            }
        case TrackingStore.monitorSession:
            let finishHandoff = { [weak self] in
                self?.extensionHandoff = nil
                completionHandler()
                self?.sync()
            }
            if let extensionHandoff {
                extensionHandoff.handleCompletion(finishHandoff)
            } else {
                extensionHandoff = MinuteUploader(identifier: identifier, handoffOnly: true, completion: finishHandoff)
            }
        default:
            completionHandler()
        }
    }
}
