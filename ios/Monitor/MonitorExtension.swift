import DeviceActivity
import Foundation

final class MonitorExtension: DeviceActivityMonitor {
    private static let uploader = MinuteUploader(identifier: TrackingStore.monitorSession)

    override func intervalDidStart(for activity: DeviceActivityName) {
        super.intervalDidStart(for: activity)
        guard let (_, day) = context(for: activity) else { return }
        TrackingStore.preferences?.set(day, forKey: anchorKey(for: activity))
        InstagramShield.clear(ifOlderThan: day)
        Self.uploader.flush()
    }

    override func intervalDidEnd(for activity: DeviceActivityName) {
        super.intervalDidEnd(for: activity)
        Self.uploader.flush()
    }

    override func eventDidReachThreshold(_ event: DeviceActivityEvent.Name, activity: DeviceActivityName) {
        super.eventDidReachThreshold(event, activity: activity)
        guard let (configuration, day) = context(for: activity),
              TrackingStore.preferences?.string(forKey: anchorKey(for: activity)) == day,
              let threshold = Int(event.rawValue), (1...configuration.limit).contains(threshold) else { return }
        let now = Date()
        let earliest = max(configuration.startedAt, Calendar.current.startOfDay(for: now))
        guard now.timeIntervalSince(earliest) >= Double(threshold * 60) else { return }
        do {
            try TrackingStore.enqueue(MinuteReport(day: day, through: threshold))
            if configuration.shieldAtLimit && threshold == configuration.limit {
                InstagramShield.apply(day: day)
            }
            Self.uploader.flush()
        } catch {
            TrackingStore.preferences?.set("Could not save a Screen Time report.", forKey: "syncStatus")
        }
    }

    private func context(for activity: DeviceActivityName) -> (TrackingConfiguration, String)? {
        guard let configuration = try? TrackingStore.configuration(),
              let runID = configuration.runID,
              activity.rawValue.hasPrefix("\(TrackingStore.activityPrefix)\(runID)."),
              let zone = TimeZone(identifier: configuration.timeZone), zone == .current else { return nil }
        return (configuration, TrackingStore.day(in: zone))
    }

    private func anchorKey(for activity: DeviceActivityName) -> String {
        "interval.\(activity.rawValue)"
    }
}
