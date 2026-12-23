import Foundation

final class MinuteUploader: NSObject, URLSessionTaskDelegate {
    private var session: URLSession!
    private let lock = NSLock()
    private var checking = false
    private var completion: (() -> Void)?
    private let handoffOnly: Bool

    init(identifier: String, handoffOnly: Bool = false, completion: (() -> Void)? = nil) {
        self.handoffOnly = handoffOnly
        self.completion = completion
        super.init()
        let configuration = URLSessionConfiguration.background(withIdentifier: identifier)
        configuration.sharedContainerIdentifier = TrackingStore.appGroup
        configuration.sessionSendsLaunchEvents = true
        configuration.isDiscretionary = false
        configuration.timeoutIntervalForRequest = 30
        configuration.timeoutIntervalForResource = 15 * 60
        session = URLSession(configuration: configuration, delegate: self, delegateQueue: nil)
    }

    func flush() {
        lock.lock()
        if checking {
            lock.unlock()
            return
        }
        checking = true
        lock.unlock()

        session.getAllTasks { [self] tasks in
            defer {
                lock.lock()
                checking = false
                lock.unlock()
            }
            guard !tasks.contains(where: { $0.state == .running || $0.state == .suspended }) else { return }
            do {
                guard let configuration = try TrackingStore.configuration(),
                      let timeZone = TimeZone(identifier: configuration.timeZone),
                      let report = try TrackingStore.pending(in: timeZone).first else { return }
                let file = try TrackingStore.directory().appendingPathComponent(report.fileName)
                var request = URLRequest(url: configuration.endpoint)
                request.httpMethod = "POST"
                request.setValue("application/json", forHTTPHeaderField: "Content-Type")
                request.setValue("Bearer \(configuration.token)", forHTTPHeaderField: "Authorization")
                let task = session.uploadTask(with: request, fromFile: file)
                task.taskDescription = report.fileName
                task.resume()
            } catch {
                TrackingStore.preferences?.set("Minutes are queued on this device.", forKey: "syncStatus")
            }
        }
    }

    func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) {
        guard let name = task.taskDescription, let report = MinuteReport(fileName: name) else { return }
        let status = (task.response as? HTTPURLResponse)?.statusCode ?? 0
        if error == nil && (200..<300).contains(status) {
            do {
                try TrackingStore.acknowledge(report)
                TrackingStore.preferences?.set("Synced through minute \(report.through) on \(report.day).", forKey: "syncStatus")
                if !handoffOnly { flush() }
            } catch {
                TrackingStore.preferences?.set("Minutes are queued on this device.", forKey: "syncStatus")
            }
        } else {
            let message = status > 0 ? "Upload rejected (\(status)). Minutes are queued." : "Minutes are queued on this device."
            TrackingStore.preferences?.set(message, forKey: "syncStatus")
        }
    }

    func handleCompletion(_ handler: @escaping () -> Void) {
        lock.lock()
        completion = handler
        lock.unlock()
    }

    func urlSessionDidFinishEvents(forBackgroundURLSession session: URLSession) {
        lock.lock()
        let handler = completion
        completion = nil
        lock.unlock()
        if handoffOnly { session.finishTasksAndInvalidate() }
        if let handler { DispatchQueue.main.async(execute: handler) }
    }
}
