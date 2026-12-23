import Foundation

struct TrackingConfiguration: Codable {
    var endpoint: URL
    var token: String
    var timeZone: String
    var runID: String?
    var startedAt: Date
    var limit: Int
    var shieldAtLimit: Bool
}

struct MinuteReport: Codable {
    let day: String
    let through: Int

    var fileName: String { "\(day)_\(through).json" }

    init(day: String, through: Int) {
        self.day = day
        self.through = through
    }

    init?(fileName: String) {
        guard fileName.hasSuffix(".json") else { return nil }
        let parts = fileName.dropLast(5).split(separator: "_")
        guard parts.count == 2, let through = Int(parts[1]), through > 0 else { return nil }
        self.init(day: String(parts[0]), through: through)
    }
}

enum TrackingStore {
    static let appGroup = "group.com.sohamgupta.instagramtax"
    static let monitorSession = "com.sohamgupta.instagramtax.monitor.upload"
    static let appSession = "com.sohamgupta.instagramtax.app.upload"
    static let activityPrefix = "instagram-tax."

    static var preferences: UserDefaults? { UserDefaults(suiteName: appGroup) }

    static func directory() throws -> URL {
        guard var directory = FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: appGroup)?
            .appendingPathComponent("InstagramTax", isDirectory: true) else {
            throw TrackingError.missingAppGroup
        }
        try FileManager.default.createDirectory(
            at: directory, withIntermediateDirectories: true,
            attributes: [.protectionKey: FileProtectionType.completeUntilFirstUserAuthentication]
        )
        var resources = URLResourceValues()
        resources.isExcludedFromBackup = true
        try directory.setResourceValues(resources)
        return directory
    }

    static func configuration() throws -> TrackingConfiguration? {
        let location = try directory().appendingPathComponent("configuration.json")
        do {
            return try JSONDecoder().decode(TrackingConfiguration.self, from: Data(contentsOf: location))
        } catch let error as NSError where error.domain == NSCocoaErrorDomain &&
            error.code == NSFileReadNoSuchFileError {
            return nil
        }
    }

    static func save(_ configuration: TrackingConfiguration) throws {
        try JSONEncoder().encode(configuration).write(
            to: directory().appendingPathComponent("configuration.json"),
            options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication]
        )
    }

    static func day(at date: Date = Date(), in timeZone: TimeZone) -> String {
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.calendar = Calendar(identifier: .gregorian)
        formatter.timeZone = timeZone
        formatter.dateFormat = "yyyy-MM-dd"
        return formatter.string(from: date)
    }

    static func enqueue(_ report: MinuteReport) throws {
        try JSONEncoder().encode(report).write(
            to: directory().appendingPathComponent(report.fileName),
            options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication]
        )
    }

    static func pending(in zone: TimeZone) throws -> [MinuteReport] {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = zone
        let today = Date()
        let firstDate = calendar.date(byAdding: .day, value: -30, to: today) ?? today
        let first = day(at: firstDate, in: zone)
        let last = day(at: today, in: zone)
        let reports = try reportFiles()
            .filter { $0.day >= first && $0.day <= last }
        return Dictionary(grouping: reports, by: \.day)
            .sorted { $0.key < $1.key }
            .compactMap { _, reports in reports.max { $0.through < $1.through } }
    }

    static func acknowledge(_ report: MinuteReport) throws {
        let folder = try directory()
        for saved in try reportFiles() where saved.day == report.day && saved.through <= report.through {
            try? FileManager.default.removeItem(at: folder.appendingPathComponent(saved.fileName))
        }
    }

    private static func reportFiles() throws -> [MinuteReport] {
        try FileManager.default.contentsOfDirectory(atPath: directory().path)
            .compactMap(MinuteReport.init(fileName:))
    }
}

enum TrackingError: LocalizedError {
    case missingAppGroup
    case invalidEndpoint
    case invalidToken
    case invalidTimeZone
    case timeZoneMismatch
    case selectOneApp

    var errorDescription: String? {
        switch self {
        case .missingAppGroup: "Enable the Instagram Tax App Group on both Xcode targets."
        case .invalidEndpoint: "Enter your HTTPS Supabase project URL."
        case .invalidToken: "Enter the iPhone device token."
        case .invalidTimeZone: "Enter a billing time zone such as America/Chicago."
        case .timeZoneMismatch: "Set the billing time zone to match this iPhone’s time zone."
        case .selectOneApp: "Select only Instagram under Apps."
        }
    }
}
