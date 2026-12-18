// Serves the bundled web app (Web/ in the app bundle) to the web view over HTTP on 127.0.0.1.
//
// The port is fixed because it is part of the page's origin: localStorage and IndexedDB, where the
// documents, details and signatures live, are keyed by origin. Changing the port loses that data.
import Foundation
import Network
import os

private let log = Logger(subsystem: "com.blakew316.suitup", category: "server")

final class LocalServer: @unchecked Sendable {
    /// Never change: see the note at the top of the file.
    static let port: UInt16 = 41739
    static let origin = URL(string: "http://127.0.0.1:41739/")!

    private let root: URL
    // Everything below is touched only on `queue`.
    private let queue = DispatchQueue(label: "com.blakew316.suitup.server")
    private var listener: NWListener?
    private var wanted = false
    private var attempts = 0

    init(root: URL) {
        self.root = root.standardizedFileURL
    }

    /// Starts listening. Safe to call when already running.
    func start() {
        queue.async {
            self.wanted = true
            self.attempts = 0
            self.bind()
        }
    }

    /// Stops listening (iOS suspends the socket in the background anyway).
    func stop() {
        queue.async {
            self.wanted = false
            self.listener?.cancel()
            self.listener = nil
        }
    }

    private func bind() {
        guard wanted, listener == nil, let port = NWEndpoint.Port(rawValue: Self.port) else { return }
        let parameters = NWParameters.tcp
        parameters.allowLocalEndpointReuse = true
        parameters.requiredLocalEndpoint = .hostPort(host: .ipv4(.loopback), port: port)
        let listener: NWListener
        do {
            listener = try NWListener(using: parameters)
        } catch {
            log.error("listener: \(error.localizedDescription, privacy: .public)")
            retry()
            return
        }
        let id = ObjectIdentifier(listener)
        listener.stateUpdateHandler = { [weak self] state in self?.listenerChanged(id, state) }
        listener.newConnectionHandler = { [weak self] connection in self?.accept(connection) }
        self.listener = listener
        listener.start(queue: queue)
    }

    private func listenerChanged(_ id: ObjectIdentifier, _ state: NWListener.State) {
        guard let current = listener, ObjectIdentifier(current) == id else { return }
        switch state {
        case .ready:
            attempts = 0
        case .failed(let error), .waiting(let error):
            // Usually the port is still held by the previous socket for a moment after returning to the foreground.
            log.error("listener state: \(error.localizedDescription, privacy: .public)")
            current.cancel()
            listener = nil
            retry()
        default:
            break
        }
    }

    private func retry() {
        guard wanted, attempts < 10 else { return }
        attempts += 1
        queue.asyncAfter(deadline: .now() + 0.4) { [weak self] in self?.bind() }
    }

    private func accept(_ connection: NWConnection) {
        connection.stateUpdateHandler = { [weak connection] state in
            if case .failed = state { connection?.cancel() }
        }
        connection.start(queue: queue)
        receive(connection, buffer: Data())
    }

    /// Reads until the end of the request head. Bodies are never needed: only GET and HEAD are served.
    private func receive(_ connection: NWConnection, buffer: Data) {
        connection.receive(minimumIncompleteLength: 1, maximumLength: 65_536) { [weak self] data, _, isComplete, error in
            guard let self else {
                connection.cancel()
                return
            }
            var buffer = buffer
            if let data { buffer.append(data) }
            if let end = buffer.range(of: Data("\r\n\r\n".utf8)) {
                self.respond(connection, head: buffer.subdata(in: buffer.startIndex..<end.lowerBound))
            } else if error != nil || isComplete || buffer.count > 32_768 {
                connection.cancel()
            } else {
                self.receive(connection, buffer: buffer)
            }
        }
    }

    private func respond(_ connection: NWConnection, head: Data) {
        let requestLine = String(decoding: head, as: UTF8.self).components(separatedBy: "\r\n").first ?? ""
        let parts = requestLine.components(separatedBy: " ")
        guard parts.count >= 2 else {
            return send(connection, status: "400 Bad Request", body: Data(), type: "text/plain", headOnly: false)
        }
        let method = parts[0]
        guard method == "GET" || method == "HEAD" else {
            return send(connection, status: "405 Method Not Allowed", body: Data(), type: "text/plain", headOnly: false)
        }
        guard let url = file(for: parts[1]), let body = try? Data(contentsOf: url, options: .mappedIfSafe) else {
            return send(connection, status: "404 Not Found", body: Data("Not found".utf8), type: "text/plain", headOnly: method == "HEAD")
        }
        send(connection, status: "200 OK", body: body, type: Self.mimeType(url.pathExtension), headOnly: method == "HEAD")
    }

    /// Maps a request target to a file inside the web root, or nil if it is missing or escapes the root.
    private func file(for target: String) -> URL? {
        var path = target
        if let cut = path.firstIndex(where: { $0 == "?" || $0 == "#" }) { path = String(path[..<cut]) }
        guard let decoded = path.removingPercentEncoding, decoded.hasPrefix("/") else { return nil }
        var relative = String(decoded.dropFirst())
        if relative.isEmpty || relative.hasSuffix("/") { relative += "index.html" }
        let url = root.appendingPathComponent(relative).standardizedFileURL
        guard url.path.hasPrefix(root.path + "/") else { return nil }
        var isDirectory: ObjCBool = false
        guard FileManager.default.fileExists(atPath: url.path, isDirectory: &isDirectory), !isDirectory.boolValue else { return nil }
        return url
    }

    private func send(_ connection: NWConnection, status: String, body: Data, type: String, headOnly: Bool) {
        let head = "HTTP/1.1 \(status)\r\n"
            + "Content-Type: \(type)\r\n"
            + "Content-Length: \(body.count)\r\n"
            + "Cache-Control: no-cache\r\n"
            + "X-Content-Type-Options: nosniff\r\n"
            + "Connection: close\r\n\r\n"
        var out = Data(head.utf8)
        if !headOnly { out.append(body) }
        connection.send(content: out, contentContext: .finalMessage, isComplete: true, completion: .contentProcessed { _ in
            connection.cancel()
        })
    }

    static func mimeType(_ ext: String) -> String {
        switch ext.lowercased() {
        case "html", "htm": "text/html; charset=utf-8"
        case "js", "mjs": "text/javascript; charset=utf-8"
        case "css": "text/css; charset=utf-8"
        case "json", "map": "application/json"
        case "wasm": "application/wasm"
        case "svg": "image/svg+xml"
        case "png": "image/png"
        case "jpg", "jpeg": "image/jpeg"
        case "webp": "image/webp"
        case "ico": "image/x-icon"
        case "woff": "font/woff"
        case "woff2": "font/woff2"
        case "ttf": "font/ttf"
        case "otf": "font/otf"
        case "icc": "application/vnd.iccprofile"
        case "bcmap", "pfb": "application/octet-stream"
        case "txt", "": "text/plain; charset=utf-8"
        default: "application/octet-stream"
        }
    }
}
