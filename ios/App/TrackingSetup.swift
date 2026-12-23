import DeviceActivity
import FamilyControls
import Foundation

@MainActor
enum TrackingSetup {
    private static let eventsPerSchedule = 30
    private static let center = DeviceActivityCenter()

    static var isRunning: Bool {
        center.activities.contains { $0.rawValue.hasPrefix(TrackingStore.activityPrefix) }
    }

    static func start(
        endpoint: String, token: String, zone: String, limit: Int,
        shieldAtLimit: Bool, selection: FamilyActivitySelection
    ) throws -> Int {
        guard let base = URLComponents(string: endpoint.trimmingCharacters(in: .whitespacesAndNewlines)),
              base.scheme == "https", let host = base.host,
              host.range(of: #"^[a-z0-9-]+\.supabase\.co$"#, options: .regularExpression) != nil,
              base.user == nil, base.password == nil, base.port == nil,
              let url = URL(string: "https://\(host)/functions/v1/minutes") else {
            throw TrackingError.invalidEndpoint
        }
        guard token.range(of: #"^[a-zA-Z0-9_-]{32,128}$"#, options: .regularExpression) != nil else {
            throw TrackingError.invalidToken
        }
        guard let timeZone = TimeZone(identifier: zone) else { throw TrackingError.invalidTimeZone }
        guard timeZone == .current else { throw TrackingError.timeZoneMismatch }
        guard selection.applicationTokens.count == 1, selection.categoryTokens.isEmpty,
              selection.webDomainTokens.isEmpty else { throw TrackingError.selectOneApp }

        let runID = UUID().uuidString
        var configuration = TrackingConfiguration(
            endpoint: url, token: token, timeZone: zone, runID: runID, startedAt: Date(), limit: limit,
            shieldAtLimit: shieldAtLimit
        )
        try InstagramShield.remember(selection)
        try TrackingStore.save(configuration)

        let schedule = DeviceActivitySchedule(
            intervalStart: DateComponents(hour: 0, minute: 0, second: 0),
            intervalEnd: DateComponents(hour: 23, minute: 59, second: 59),
            repeats: true
        )
        var registered = 0
        for first in stride(from: 1, through: limit, by: eventsPerSchedule) {
            let last = min(first + eventsPerSchedule - 1, limit)
            let name = DeviceActivityName("\(TrackingStore.activityPrefix)\(runID).\(first)")
            var events: [DeviceActivityEvent.Name: DeviceActivityEvent] = [:]
            for minute in first...last {
                events[.init(String(minute))] = DeviceActivityEvent(
                    applications: selection.applicationTokens,
                    threshold: DateComponents(hour: minute / 60, minute: minute % 60),
                    includesPastActivity: false
                )
            }
            do {
                try center.startMonitoring(name, during: schedule, events: events)
                registered = last
            } catch {
                if registered == 0 {
                    configuration.runID = nil
                    try TrackingStore.save(configuration)
                    throw error
                }
                configuration.limit = registered
                do {
                    try TrackingStore.save(configuration)
                } catch {
                    stopActivities()
                    throw error
                }
                return registered
            }
        }
        return registered
    }

    static func stop() throws {
        stopActivities()
        InstagramShield.clear()
        if var configuration = try TrackingStore.configuration() {
            configuration.runID = nil
            try TrackingStore.save(configuration)
        }
    }

    private static func stopActivities() {
        let activities = center.activities.filter { $0.rawValue.hasPrefix(TrackingStore.activityPrefix) }
        if !activities.isEmpty { center.stopMonitoring(activities) }
    }
}
