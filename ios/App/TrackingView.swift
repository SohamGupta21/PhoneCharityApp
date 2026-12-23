import FamilyControls
import SwiftUI

@MainActor
struct TrackingView: View {
    let sync: () -> Void

    @State private var selection = FamilyActivitySelection()
    @State private var showingPicker = false
    @State private var running = false
    @State private var endpoint = ""
    @State private var token = ""
    @State private var storedToken = ""
    @State private var timeZone = "America/Chicago"
    @State private var limit = 360
    @State private var shield = false
    @State private var status = ""

    var body: some View {
        NavigationStack {
            Form {
                Section("iPhone usage") {
                    if running {
                        Text("Tracking up to \(limit) min per day")
                        Button("Stop tracking", role: .destructive, action: stop)
                    } else {
                        Button(selection.applicationTokens.isEmpty ? "Choose Instagram" : "Change selected app") {
                            Task { await chooseInstagram() }
                        }
                        Picker("Daily tracking limit", selection: $limit) {
                            ForEach([30, 60, 120, 240, 360, 600], id: \.self) { minutes in
                                Text("\(minutes) min").tag(minutes)
                            }
                        }
                        Toggle("Block Instagram at the limit", isOn: $shield)
                    }
                }
                if !running {
                    Section("Ledger") {
                        TextField("Supabase project URL", text: $endpoint)
                            .textInputAutocapitalization(.never)
                            .keyboardType(.URL)
                            .autocorrectionDisabled()
                        SecureField(storedToken.isEmpty ? "iPhone device token" : "Device token saved", text: $token)
                        TextField("Billing time zone", text: $timeZone)
                            .textInputAutocapitalization(.never)
                            .autocorrectionDisabled()
                        Button("Start tracking", action: start)
                    }
                }
                Section {
                    Button("Sync queued minutes") {
                        sync()
                        status = TrackingStore.preferences?.string(forKey: "syncStatus") ?? "Sync requested."
                    }
                    if !status.isEmpty {
                        Text(status).font(.footnote).accessibilityAddTraits(.updatesFrequently)
                    }
                } footer: {
                    Text("Both devices share one daily allowance. Extra minutes cost $1 in Stripe test mode.")
                }
                Section {
                    Link(
                        "Donate to Lurie Children’s",
                        destination: URL(string: "https://my.luriechildrens.org/page/43035/donate/1")!
                    )
                }
            }
            .navigationTitle("Instagram Tax")
            .familyActivityPicker(isPresented: $showingPicker, selection: $selection)
            .onAppear(perform: load)
        }
    }

    private func load() {
        running = TrackingSetup.isRunning && AuthorizationCenter.shared.authorizationStatus == .approved
        if let configuration = try? TrackingStore.configuration() {
            endpoint = configuration.endpoint.absoluteString
            timeZone = configuration.timeZone
            storedToken = configuration.token
            limit = configuration.limit
            shield = configuration.shieldAtLimit
        }
        if let data = TrackingStore.preferences?.data(forKey: InstagramShield.tokenKey),
           let saved = try? JSONDecoder().decode(FamilyActivitySelection.self, from: data) {
            selection = saved
        }
        status = TrackingStore.preferences?.string(forKey: "syncStatus") ?? ""
    }

    private func chooseInstagram() async {
        do {
            try await AuthorizationCenter.shared.requestAuthorization(for: .individual)
            showingPicker = true
        } catch {
            status = error.localizedDescription
        }
    }

    private func start() {
        Task {
            do {
                try await AuthorizationCenter.shared.requestAuthorization(for: .individual)
                // Clear stale activities if iOS previously revoked permission.
                if TrackingSetup.isRunning { try TrackingSetup.stop() }
                let desired = limit
                limit = try TrackingSetup.start(
                    endpoint: endpoint, token: token.isEmpty ? storedToken : token,
                    zone: timeZone.trimmingCharacters(in: .whitespacesAndNewlines),
                    limit: desired, shieldAtLimit: shield, selection: selection
                )
                if !token.isEmpty { storedToken = token }
                token = ""
                running = true
                status = limit == desired ? "Tracking is on." : "iOS accepted schedules for \(limit) min per day."
                sync()
            } catch {
                status = error.localizedDescription
            }
        }
    }

    private func stop() {
        do {
            try TrackingSetup.stop()
            running = false
            status = "Tracking stopped. Queued minutes can still sync."
        } catch {
            status = error.localizedDescription
        }
    }
}
