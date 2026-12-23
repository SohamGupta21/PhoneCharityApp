import FamilyControls
import ManagedSettings

enum InstagramShield {
    static let store = ManagedSettingsStore(named: .init("instagram-tax"))
    static let tokenKey = "shieldSelection"

    static func remember(_ selection: FamilyActivitySelection) throws {
        let encoded = try JSONEncoder().encode(selection)
        TrackingStore.preferences?.set(encoded, forKey: tokenKey)
    }

    static func apply(day: String) {
        guard let data = TrackingStore.preferences?.data(forKey: tokenKey),
              let selection = try? JSONDecoder().decode(FamilyActivitySelection.self, from: data) else { return }
        store.shield.applications = selection.applicationTokens
        TrackingStore.preferences?.set(day, forKey: "shieldDay")
    }

    static func clear(ifOlderThan day: String) {
        if let previous = TrackingStore.preferences?.string(forKey: "shieldDay"), previous < day {
            clear()
        }
    }

    static func clear() {
        store.clearAllSettings()
        TrackingStore.preferences?.removeObject(forKey: "shieldDay")
    }
}
