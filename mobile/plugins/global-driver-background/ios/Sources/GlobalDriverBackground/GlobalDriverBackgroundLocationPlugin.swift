import Capacitor
import CoreLocation
import Foundation
import Security
import SQLite3
import UIKit

private struct TrackingSession: Codable {
    var sessionId: String
    var deviceId: String
    var userId: String
    var manifestIds: [String]
    var ingestUrl: String
    var active: Bool
    var stopRequestedByServer: Bool
}

private struct QueuedSample {
    let sampleId: String
    let capturedAt: String
    let payload: [String: Any]
}

private final class LocationQueueStore {
    private let lock = NSRecursiveLock()
    private var database: OpaquePointer?

    init() throws {
        let base = try FileManager.default.url(
            for: .applicationSupportDirectory,
            in: .userDomainMask,
            appropriateFor: nil,
            create: true
        ).appendingPathComponent("GlobalDriverBackground", isDirectory: true)
        try FileManager.default.createDirectory(at: base, withIntermediateDirectories: true)
        try? FileManager.default.setAttributes(
            [.protectionKey: FileProtectionType.completeUntilFirstUserAuthentication],
            ofItemAtPath: base.path
        )
        let dbURL = base.appendingPathComponent("location-queue.sqlite")
        guard sqlite3_open_v2(dbURL.path, &database, SQLITE_OPEN_CREATE | SQLITE_OPEN_READWRITE | SQLITE_OPEN_FULLMUTEX, nil) == SQLITE_OK else {
            let message = database.flatMap { String(cString: sqlite3_errmsg($0)) } ?? "SQLite open failed"
            throw NSError(domain: "GlobalDriverBackground", code: 1, userInfo: [NSLocalizedDescriptionKey: message])
        }
        sqlite3_busy_timeout(database, 5000)
        _ = execute("PRAGMA journal_mode=WAL")
        _ = execute("PRAGMA synchronous=FULL")
        try executeOrThrow("CREATE TABLE IF NOT EXISTS metadata (key TEXT PRIMARY KEY NOT NULL, value TEXT NOT NULL)")
        try executeOrThrow("CREATE TABLE IF NOT EXISTS queue (sample_id TEXT PRIMARY KEY NOT NULL, captured_at TEXT NOT NULL, payload TEXT NOT NULL)")
        try executeOrThrow("CREATE INDEX IF NOT EXISTS queue_captured_at_idx ON queue(captured_at)")
        try? FileManager.default.setAttributes(
            [.protectionKey: FileProtectionType.completeUntilFirstUserAuthentication],
            ofItemAtPath: dbURL.path
        )
    }

    deinit {
        if let database { sqlite3_close(database) }
    }

    func loadSession() -> TrackingSession? {
        lock.lock(); defer { lock.unlock() }
        guard let raw = textForQuery("SELECT value FROM metadata WHERE key = 'session' LIMIT 1"),
              let data = raw.data(using: .utf8) else { return nil }
        return try? JSONDecoder().decode(TrackingSession.self, from: data)
    }

    func saveSession(_ session: TrackingSession) throws {
        let data = try JSONEncoder().encode(session)
        guard let value = String(data: data, encoding: .utf8) else {
            throw NSError(domain: "GlobalDriverBackground", code: 2, userInfo: [NSLocalizedDescriptionKey: "Could not encode session"])
        }
        lock.lock(); defer { lock.unlock() }
        guard let db = database else { throw storeError("SQLite is unavailable") }
        var statement: OpaquePointer?
        guard sqlite3_prepare_v2(db, "INSERT INTO metadata(key,value) VALUES('session',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value", -1, &statement, nil) == SQLITE_OK else {
            throw storeError("Could not prepare session update")
        }
        defer { sqlite3_finalize(statement) }
        bind(value, to: 1, in: statement)
        guard sqlite3_step(statement) == SQLITE_DONE else { throw storeError("Could not persist session") }
    }

    func clearSession() throws {
        lock.lock(); defer { lock.unlock() }
        try executeOrThrow("DELETE FROM metadata WHERE key = 'session'")
    }

    func enqueue(sampleId: String, capturedAt: String, payload: [String: Any]) throws {
        let data = try JSONSerialization.data(withJSONObject: payload, options: [.sortedKeys, .fragmentsAllowed])
        guard let json = String(data: data, encoding: .utf8), let db = database else { throw storeError("Could not encode queued sample") }
        lock.lock(); defer { lock.unlock() }
        var statement: OpaquePointer?
        guard sqlite3_prepare_v2(db, "INSERT OR IGNORE INTO queue(sample_id,captured_at,payload) VALUES(?,?,?)", -1, &statement, nil) == SQLITE_OK else {
            throw storeError("Could not prepare queue insert")
        }
        defer { sqlite3_finalize(statement) }
        bind(sampleId, to: 1, in: statement)
        bind(capturedAt, to: 2, in: statement)
        bind(json, to: 3, in: statement)
        guard sqlite3_step(statement) == SQLITE_DONE else { throw storeError("Could not persist sample") }
    }

    func pendingCount() -> Int {
        lock.lock(); defer { lock.unlock() }
        guard let db = database else { return 0 }
        var statement: OpaquePointer?
        guard sqlite3_prepare_v2(db, "SELECT COUNT(*) FROM queue", -1, &statement, nil) == SQLITE_OK else { return 0 }
        defer { sqlite3_finalize(statement) }
        return sqlite3_step(statement) == SQLITE_ROW ? Int(sqlite3_column_int64(statement, 0)) : 0
    }

    func oldestSamples(limit: Int = 100) -> [QueuedSample] {
        lock.lock(); defer { lock.unlock() }
        guard let db = database else { return [] }
        var statement: OpaquePointer?
        guard sqlite3_prepare_v2(db, "SELECT sample_id,captured_at,payload FROM queue ORDER BY captured_at,sample_id LIMIT ?", -1, &statement, nil) == SQLITE_OK else { return [] }
        defer { sqlite3_finalize(statement) }
        sqlite3_bind_int(statement, 1, Int32(max(1, min(limit, 500))))
        var result: [QueuedSample] = []
        while sqlite3_step(statement) == SQLITE_ROW {
            guard let id = columnText(statement, 0), let date = columnText(statement, 1),
                  let json = columnText(statement, 2), let data = json.data(using: .utf8),
                  let object = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { continue }
            result.append(QueuedSample(sampleId: id, capturedAt: date, payload: object))
        }
        return result
    }

    func deleteSamples(ids: [String]) throws {
        guard !ids.isEmpty else { return }
        lock.lock(); defer { lock.unlock() }
        guard let db = database else { throw storeError("SQLite is unavailable") }
        guard sqlite3_exec(db, "BEGIN IMMEDIATE TRANSACTION", nil, nil, nil) == SQLITE_OK else { throw storeError("Could not start queue acknowledgement transaction") }
        var statement: OpaquePointer?
        guard sqlite3_prepare_v2(db, "DELETE FROM queue WHERE sample_id = ?", -1, &statement, nil) == SQLITE_OK else {
            sqlite3_exec(db, "ROLLBACK", nil, nil, nil)
            throw storeError("Could not prepare acknowledged sample deletion")
        }
        defer { sqlite3_finalize(statement) }
        for id in ids {
            sqlite3_reset(statement)
            sqlite3_clear_bindings(statement)
            bind(id, to: 1, in: statement)
            guard sqlite3_step(statement) == SQLITE_DONE else {
                sqlite3_exec(db, "ROLLBACK", nil, nil, nil)
                throw storeError("Could not delete acknowledged sample")
            }
        }
        guard sqlite3_exec(db, "COMMIT", nil, nil, nil) == SQLITE_OK else {
            sqlite3_exec(db, "ROLLBACK", nil, nil, nil)
            throw storeError("Could not commit queue acknowledgement")
        }
    }

    private func execute(_ sql: String) -> Bool {
        lock.lock(); defer { lock.unlock() }
        guard let database else { return false }
        return sqlite3_exec(database, sql, nil, nil, nil) == SQLITE_OK
    }

    private func executeOrThrow(_ sql: String) throws {
        guard execute(sql) else { throw storeError("SQLite statement failed") }
    }

    private func textForQuery(_ sql: String) -> String? {
        lock.lock(); defer { lock.unlock() }
        guard let db = database else { return nil }
        var statement: OpaquePointer?
        guard sqlite3_prepare_v2(db, sql, -1, &statement, nil) == SQLITE_OK else { return nil }
        defer { sqlite3_finalize(statement) }
        return sqlite3_step(statement) == SQLITE_ROW ? columnText(statement, 0) : nil
    }

    private func bind(_ value: String, to index: Int32, in statement: OpaquePointer?) {
        value.withCString { pointer in
            sqlite3_bind_text(statement, index, pointer, -1, Self.sqliteTransient)
        }
    }

    private func columnText(_ statement: OpaquePointer?, _ index: Int32) -> String? {
        guard let value = sqlite3_column_text(statement, index) else { return nil }
        return String(cString: value)
    }

    private func storeError(_ message: String) -> NSError {
        let detail = database.flatMap { String(cString: sqlite3_errmsg($0)) } ?? message
        return NSError(domain: "GlobalDriverBackground", code: 3, userInfo: [NSLocalizedDescriptionKey: "\(message): \(detail)"])
    }

    private static let sqliteTransient = unsafeBitCast(-1, to: sqlite3_destructor_type.self)
}

private enum TrackingSecrets {
    private static let service = "com.globaldriver.backgroundlocation"
    private static let tokenAccount = "tracking-token"
    private static let apiKeyAccount = "api-key"

    static func save(token: String, apiKey: String) throws {
        try save(token, account: tokenAccount)
        do { try save(apiKey, account: apiKeyAccount) }
        catch { try? delete(account: tokenAccount); throw error }
    }

    static func values() -> (token: String, apiKey: String)? {
        guard let token = read(account: tokenAccount), let apiKey = read(account: apiKeyAccount) else { return nil }
        return (token, apiKey)
    }

    static func clear() {
        try? delete(account: tokenAccount)
        try? delete(account: apiKeyAccount)
    }

    private static func save(_ value: String, account: String) throws {
        try? delete(account: account)
        guard let data = value.data(using: .utf8) else { throw keychainError("Credential encoding failed") }
        let query: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrAccount as String: account,
            kSecAttrAccessible as String: kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly,
            kSecValueData as String: data
        ]
        let status = SecItemAdd(query as CFDictionary, nil)
        guard status == errSecSuccess else { throw keychainError("Could not store credential", status: status) }
    }

    private static func read(account: String) -> String? {
        let query: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrAccount as String: account,
            kSecReturnData as String: true,
            kSecMatchLimit as String: kSecMatchLimitOne
        ]
        var result: CFTypeRef?
        guard SecItemCopyMatching(query as CFDictionary, &result) == errSecSuccess,
              let data = result as? Data else { return nil }
        return String(data: data, encoding: .utf8)
    }

    private static func delete(account: String) throws {
        let query: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrAccount as String: account
        ]
        let status = SecItemDelete(query as CFDictionary)
        guard status == errSecSuccess || status == errSecItemNotFound else { throw keychainError("Could not delete credential", status: status) }
    }

    private static func keychainError(_ message: String, status: OSStatus = errSecParam) -> NSError {
        NSError(domain: "GlobalDriverBackground.Keychain", code: Int(status), userInfo: [NSLocalizedDescriptionKey: message])
    }
}

@objc(GlobalDriverBackgroundLocationPlugin)
public class GlobalDriverBackgroundLocationPlugin: CAPPlugin, CAPBridgedPlugin, CLLocationManagerDelegate {
    public let identifier = "GlobalDriverBackgroundLocationPlugin"
    public let jsName = "GlobalDriverBackgroundLocation"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "requestPermissions", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "start", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "updateManifests", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "recordLogout", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "getStatus", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "stop", returnType: CAPPluginReturnPromise)
    ]

    private var locationManager: CLLocationManager!
    private var store: LocationQueueStore?
    private var currentSession: TrackingSession?
    private var permissionsCalls: [CAPPluginCall] = []
    private var alwaysRequestIssued = false
    private var flushInFlight = false
    private var flushTimer: Timer?
    private let stateLock = NSRecursiveLock()

    public override func load() {
        super.load()
        do { store = try LocationQueueStore() }
        catch { NSLog("GlobalDriverBackground: queue initialization failed: %@", error.localizedDescription) }
        locationManager = CLLocationManager()
        locationManager.delegate = self
        locationManager.desiredAccuracy = kCLLocationAccuracyBest
        locationManager.distanceFilter = 10
        currentSession = store?.loadSession()
        if var session = currentSession, session.active {
            if locationManager.authorizationStatus == .authorizedAlways {
                enableLocationUpdates()
            } else {
                session.active = false
                currentSession = session
                try? store?.saveSession(session)
            }
        }
        flushTimer = Timer.scheduledTimer(withTimeInterval: 30, repeats: true) { [weak self] _ in
            self?.flushQueue()
        }
        NotificationCenter.default.addObserver(self, selector: #selector(appDidBecomeActive), name: UIApplication.didBecomeActiveNotification, object: nil)
    }

    deinit {
        flushTimer?.invalidate()
        NotificationCenter.default.removeObserver(self)
    }

    @objc public override func requestPermissions(_ call: CAPPluginCall) {
        let status = locationManager.authorizationStatus
        if status == .authorizedAlways {
            call.resolve(["foreground": true, "background": true])
            return
        }
        if status == .denied || status == .restricted {
            call.resolve(["foreground": false, "background": false])
            return
        }
        permissionsCalls.append(call)
        if status == .notDetermined {
            locationManager.requestWhenInUseAuthorization()
        } else if status == .authorizedWhenInUse {
            requestAlwaysAuthorizationIfNeeded()
        }
        DispatchQueue.main.asyncAfter(deadline: .now() + 35) { [weak self] in
            guard let self, !self.permissionsCalls.isEmpty else { return }
            self.resolvePermissionCalls(foreground: self.locationManager.authorizationStatus == .authorizedWhenInUse || self.locationManager.authorizationStatus == .authorizedAlways,
                                        background: self.locationManager.authorizationStatus == .authorizedAlways)
        }
    }

    @objc public func start(_ call: CAPPluginCall) {
        guard let store else {
            call.reject("Persistent location queue is unavailable", "persistence_error")
            return
        }
        guard locationManager.authorizationStatus == .authorizedAlways else {
            call.reject("Always location permission is required before starting background tracking", "permission_required")
            return
        }
        guard let sessionId = nonEmptyString(call, "sessionId"),
              let trackingToken = nonEmptyString(call, "trackingToken"),
              let apiKey = nonEmptyString(call, "apiKey"),
              let deviceId = nonEmptyString(call, "deviceId"),
              let userId = nonEmptyString(call, "userId"),
              let ingestUrl = nonEmptyString(call, "ingestUrl"),
              let url = URL(string: ingestUrl), url.scheme?.lowercased() == "https",
              let manifestIds = stringArray(call, "manifestIds") else {
            call.reject("start requires sessionId, trackingToken, apiKey, deviceId, userId, manifestIds, and a valid ingestUrl", "invalid_arguments")
            return
        }
        if let existing = currentSession, existing.sessionId != sessionId, (store?.pendingCount() ?? 0) > 0 {
            call.reject("Pending samples from the previous session must be acknowledged before starting another session", "pending_samples")
            return
        }
        do {
            if currentSession?.sessionId != sessionId { TrackingSecrets.clear() }
            try TrackingSecrets.save(token: trackingToken, apiKey: apiKey)
            let session = TrackingSession(sessionId: sessionId, deviceId: deviceId, userId: userId,
                                          manifestIds: manifestIds, ingestUrl: url.absoluteString,
                                          active: true, stopRequestedByServer: false)
            try store.saveSession(session)
            currentSession = session
            enableLocationUpdates()
            locationManager.requestLocation()
            call.resolve()
        } catch {
            TrackingSecrets.clear()
            call.reject("Could not persist tracking session: \(error.localizedDescription)", "persistence_error")
        }
    }

    @objc public func updateManifests(_ call: CAPPluginCall) {
        guard let store, var session = currentSession, let manifestIds = stringArray(call, "manifestIds") else {
            call.reject("updateManifests requires an active session and a manifestIds array", "invalid_arguments")
            return
        }
        session.manifestIds = manifestIds
        do {
            try store.saveSession(session)
            currentSession = session
            call.resolve()
        } catch { call.reject("Could not update manifests: \(error.localizedDescription)", "persistence_error") }
    }

    @objc public func recordLogout(_ call: CAPPluginCall) {
        guard let session = currentSession,
              let sessionId = nonEmptyString(call, "sessionId"),
              let deviceId = nonEmptyString(call, "deviceId"),
              let occurredAt = nonEmptyString(call, "occurredAt"),
              session.sessionId == sessionId, session.deviceId == deviceId,
              ISO8601DateFormatter().date(from: occurredAt) != nil,
              let store else {
            call.reject("recordLogout requires a matching persisted session, deviceId, and ISO-8601 occurredAt", "invalid_arguments")
            return
        }
        let sampleId = UUID().uuidString.lowercased()
        let payload: [String: Any] = [
            "sample_id": sampleId,
            "event_type": "logout",
            "session_id": sessionId,
            "device_id": deviceId,
            "occurred_at": occurredAt,
            "captured_at": occurredAt
        ]
        do {
            try store.enqueue(sampleId: sampleId, capturedAt: occurredAt, payload: payload)
            call.resolve()
            flushQueue()
        } catch { call.reject("Could not queue logout event: \(error.localizedDescription)", "persistence_error") }
    }

    @objc public func getStatus(_ call: CAPPluginCall) {
        let session = currentSession
        call.resolve([
            "active": session?.active ?? false,
            "sessionId": session?.sessionId as Any? ?? NSNull(),
            "deviceId": session?.deviceId as Any? ?? NSNull(),
            "userId": session?.userId as Any? ?? NSNull(),
            "manifestIds": session?.manifestIds ?? [],
            "pendingSamples": store?.pendingCount() ?? 0
        ])
    }

    @objc public func stop(_ call: CAPPluginCall) {
        guard var session = currentSession else {
            call.resolve()
            return
        }
        guard call.getBool("serverConfirmed") == true else {
            call.reject("The server must confirm that no operational manifest remains before stopping tracking", "server_confirmation_required")
            return
        }
        guard let store else {
            call.reject("Persistent location queue is unavailable", "persistence_error")
            return
        }
        session.active = false
        session.stopRequestedByServer = true
        do {
            try store.saveSession(session)
            currentSession = session
            locationManager.stopUpdatingLocation()
            locationManager.allowsBackgroundLocationUpdates = false
            call.resolve()
            flushQueue()
            finishServerStopIfQueueDrained()
        } catch { call.reject("Could not persist stop state: \(error.localizedDescription)", "persistence_error") }
    }

    public func locationManagerDidChangeAuthorization(_ manager: CLLocationManager) {
        let status = manager.authorizationStatus
        if status == .authorizedWhenInUse {
            requestAlwaysAuthorizationIfNeeded()
        } else if status == .authorizedAlways {
            alwaysRequestIssued = false
            resolvePermissionCalls(foreground: true, background: true)
            if currentSession?.active == true { enableLocationUpdates() }
        } else if status == .denied || status == .restricted {
            alwaysRequestIssued = false
            resolvePermissionCalls(foreground: false, background: false)
        }
    }

    public func locationManager(_ manager: CLLocationManager, didUpdateLocations locations: [CLLocation]) {
        guard let session = currentSession, session.active, let store else { return }
        for location in locations {
            let coordinate = location.coordinate
            guard CLLocationCoordinate2DIsValid(coordinate), coordinate.latitude.isFinite, coordinate.longitude.isFinite,
                  !(coordinate.latitude == 0 && coordinate.longitude == 0),
                  location.horizontalAccuracy >= 0, location.horizontalAccuracy.isFinite else { continue }
            let capturedAt = Self.iso8601(location.timestamp)
            let sampleId = UUID().uuidString.lowercased()
            var payload: [String: Any] = [
                "sample_id": sampleId,
                "event_type": "location",
                "session_id": session.sessionId,
                "device_id": session.deviceId,
                "user_id": session.userId,
                "manifest_ids": session.manifestIds,
                "latitude": coordinate.latitude,
                "longitude": coordinate.longitude,
                "accuracy_m": location.horizontalAccuracy,
                "captured_at": capturedAt
            ]
            if location.verticalAccuracy >= 0 && location.verticalAccuracy.isFinite { payload["altitude"] = location.altitude }
            if location.speed >= 0 && location.speed.isFinite { payload["speed_mps"] = location.speed }
            if location.course >= 0 && location.course.isFinite { payload["heading_deg"] = location.course }
            do { try store.enqueue(sampleId: sampleId, capturedAt: capturedAt, payload: payload) }
            catch { NSLog("GlobalDriverBackground: failed to queue location: %@", error.localizedDescription) }
        }
        flushQueue()
    }

    public func locationManager(_ manager: CLLocationManager, didFailWithError error: Error) {
        NSLog("GlobalDriverBackground: location update failed: %@", error.localizedDescription)
    }

    @objc private func appDidBecomeActive() { flushQueue() }

    private func requestAlwaysAuthorizationIfNeeded() {
        guard !alwaysRequestIssued, locationManager.authorizationStatus == .authorizedWhenInUse else { return }
        alwaysRequestIssued = true
        locationManager.requestAlwaysAuthorization()
    }

    private func resolvePermissionCalls(foreground: Bool, background: Bool) {
        let calls = permissionsCalls
        permissionsCalls.removeAll()
        alwaysRequestIssued = false
        for call in calls { call.resolve(["foreground": foreground, "background": background]) }
    }

    private func enableLocationUpdates() {
        guard locationManager.authorizationStatus == .authorizedAlways else { return }
        locationManager.allowsBackgroundLocationUpdates = true
        locationManager.pausesLocationUpdatesAutomatically = false
        locationManager.showsBackgroundLocationIndicator = true
        locationManager.startUpdatingLocation()
    }

    private func flushQueue() {
        stateLock.lock()
        guard !flushInFlight, let session = currentSession,
              let credentials = TrackingSecrets.values(), let store else {
            stateLock.unlock()
            return
        }
        let pending = store.oldestSamples(limit: 100)
        guard !pending.isEmpty, let url = URL(string: session.ingestUrl), url.scheme?.lowercased() == "https" else {
            stateLock.unlock()
            finishServerStopIfQueueDrained()
            return
        }
        let isLogoutBatch = pending.first?.payload["event_type"] as? String == "logout"
        let batch = pending.filter { ($0.payload["event_type"] as? String == "logout") == isLogoutBatch }
        flushInFlight = true
        stateLock.unlock()

        let backgroundTask = UIApplication.shared.beginBackgroundTask(withName: "GlobalDriverLocationUpload") {}
        if isLogoutBatch {
            flushLogoutBatch(batch, index: 0, session: session, credentials: credentials, url: url, backgroundTask: backgroundTask)
            return
        }
        let body: [String: Any] = [
            "session_id": session.sessionId,
            "device_id": session.deviceId,
            "user_id": session.userId,
            "manifest_ids": session.manifestIds,
            "samples": batch.map(\.payload)
        ]
        guard let bodyData = try? JSONSerialization.data(withJSONObject: body, options: [.sortedKeys]) else {
            UIApplication.shared.endBackgroundTask(backgroundTask)
            markFlushComplete()
            return
        }
        var request = URLRequest(url: url, timeoutInterval: 30)
        request.httpMethod = "POST"
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.setValue(credentials.apiKey, forHTTPHeaderField: "apikey")
        request.setValue("Bearer \(credentials.token)", forHTTPHeaderField: "Authorization")
        request.httpBody = bodyData
        URLSession.shared.dataTask(with: request) { [weak self] data, response, error in
            guard let self else {
                UIApplication.shared.endBackgroundTask(backgroundTask)
                return
            }
            DispatchQueue.main.async {
                defer { UIApplication.shared.endBackgroundTask(backgroundTask) }
                if error == nil, let http = response as? HTTPURLResponse, (200...299).contains(http.statusCode) {
                    let responseObject = data.flatMap { try? JSONSerialization.jsonObject(with: $0) as? [String: Any] } ?? [:]
                    let idsToDelete: [String]
                    if let acknowledged = responseObject["acknowledged_sample_ids"] as? [String] {
                        idsToDelete = acknowledged.filter { id in batch.contains(where: { $0.sampleId == id }) }
                    } else if let acknowledged = responseObject["acknowledgedSampleIds"] as? [String] {
                        idsToDelete = acknowledged.filter { id in batch.contains(where: { $0.sampleId == id }) }
                    } else if (responseObject["acknowledged"] as? Bool) == false || (responseObject["accepted"] as? Bool) == false {
                        idsToDelete = []
                    } else {
                        // A successful endpoint response acknowledges the submitted batch unless it explicitly returns a partial ID list.
                        idsToDelete = batch.map(\.sampleId)
                    }
                    do { try store.deleteSamples(ids: idsToDelete) }
                    catch { NSLog("GlobalDriverBackground: could not remove acknowledged rows: %@", error.localizedDescription) }
                    if responseObject["stop_tracking"] as? Bool == true {
                        self.applyServerStop()
                    }
                } else if let error {
                    NSLog("GlobalDriverBackground: upload failed; retaining queue: %@", error.localizedDescription)
                } else if let http = response as? HTTPURLResponse {
                    NSLog("GlobalDriverBackground: endpoint returned HTTP %ld; retaining queue", http.statusCode)
                }
                self.markFlushComplete()
                self.finishServerStopIfQueueDrained()
                if store.pendingCount() > 0 { self.scheduleRetry() }
            }
        }.resume()
    }

    private func flushLogoutBatch(_ batch: [QueuedSample], index: Int, session: TrackingSession,
                                  credentials: (token: String, apiKey: String), url: URL,
                                  backgroundTask: UIBackgroundTaskIdentifier) {
        guard index < batch.count else {
            UIApplication.shared.endBackgroundTask(backgroundTask)
            markFlushComplete()
            finishServerStopIfQueueDrained()
            if (store?.pendingCount() ?? 0) > 0 { scheduleRetry() }
            return
        }
        let event = batch[index]
        let body: [String: Any] = [
            "action": "logout",
            "event_id": event.sampleId,
            "session_id": session.sessionId,
            "device_id": session.deviceId,
            "occurred_at": event.payload["occurred_at"] as? String ?? event.capturedAt
        ]
        guard let bodyData = try? JSONSerialization.data(withJSONObject: body, options: [.sortedKeys]) else {
            UIApplication.shared.endBackgroundTask(backgroundTask)
            markFlushComplete()
            scheduleRetry()
            return
        }
        var request = URLRequest(url: url, timeoutInterval: 30)
        request.httpMethod = "POST"
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.setValue(credentials.apiKey, forHTTPHeaderField: "apikey")
        request.setValue("Bearer \(credentials.token)", forHTTPHeaderField: "Authorization")
        request.httpBody = bodyData
        URLSession.shared.dataTask(with: request) { [weak self] data, response, error in
            guard let self else {
                UIApplication.shared.endBackgroundTask(backgroundTask)
                return
            }
            DispatchQueue.main.async {
                if error == nil, let http = response as? HTTPURLResponse, (200...299).contains(http.statusCode) {
                    let responseObject = data.flatMap { try? JSONSerialization.jsonObject(with: $0) as? [String: Any] } ?? [:]
                    if responseObject["logout_recorded"] as? Bool == true || responseObject["ignored"] as? Bool == true {
                        do { try self.store?.deleteSamples(ids: [event.sampleId]) }
                        catch { NSLog("GlobalDriverBackground: could not remove acknowledged logout: %@", error.localizedDescription) }
                    } else {
                        NSLog("GlobalDriverBackground: logout was not acknowledged; retaining queue row")
                        UIApplication.shared.endBackgroundTask(backgroundTask)
                        self.markFlushComplete()
                        self.scheduleRetry()
                        return
                    }
                    if responseObject["stop_tracking"] as? Bool == true { self.applyServerStop() }
                    self.flushLogoutBatch(batch, index: index + 1, session: session, credentials: credentials, url: url, backgroundTask: backgroundTask)
                } else {
                    if let error { NSLog("GlobalDriverBackground: logout upload failed; retaining queue: %@", error.localizedDescription) }
                    else if let http = response as? HTTPURLResponse { NSLog("GlobalDriverBackground: logout endpoint returned HTTP %ld; retaining queue", http.statusCode) }
                    UIApplication.shared.endBackgroundTask(backgroundTask)
                    self.markFlushComplete()
                    self.scheduleRetry()
                }
            }
        }.resume()
    }

    private func applyServerStop() {
        guard var session = currentSession else { return }
        session.active = false
        session.stopRequestedByServer = true
        currentSession = session
        try? store?.saveSession(session)
        locationManager.stopUpdatingLocation()
        locationManager.allowsBackgroundLocationUpdates = false
    }

    private func finishServerStopIfQueueDrained() {
        guard let session = currentSession, session.stopRequestedByServer,
              (store?.pendingCount() ?? 0) == 0 else { return }
        TrackingSecrets.clear()
        try? store?.clearSession()
        currentSession = nil
    }

    private func scheduleRetry() {
        DispatchQueue.main.asyncAfter(deadline: .now() + 15) { [weak self] in self?.flushQueue() }
    }

    private func markFlushComplete() {
        stateLock.lock(); flushInFlight = false; stateLock.unlock()
    }

    private func nonEmptyString(_ call: CAPPluginCall, _ key: String) -> String? {
        guard let value = call.getString(key)?.trimmingCharacters(in: .whitespacesAndNewlines), !value.isEmpty else { return nil }
        return value
    }

    private func stringArray(_ call: CAPPluginCall, _ key: String) -> [String]? {
        guard let values = call.getArray(key, String.self) else { return nil }
        return Array(Set(values.map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }.filter { !$0.isEmpty })).sorted()
    }

    private static func iso8601(_ date: Date) -> String {
        let formatter = ISO8601DateFormatter()
        formatter.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        return formatter.string(from: date)
    }
}
