// Serves the web app to the web view over HTTP on 127.0.0.1: the copy built into the app (Web/ in the bundle) or a
// newer one downloaded from the website (WebUpdate.swift). Also moves PDF bytes between the app and the page at
// /blob/<token> (BlobStore.swift).
//
// The port is fixed because it is part of the page's origin: localStorage and IndexedDB, where the
// documents, details and signatures live, are keyed by origin. Changing the port loses that data.
//
// Any local process on the Mac can connect. Requests must name Host 127.0.0.1:41739 (which also stops DNS
// rebinding), an Origin header must be the page's own, and /blob/ needs a live single-use token. Nothing lists.
import Foundation
import Network
import os

private let log = Logger(subsystem: "com.blakew316.suitup", category: "server")

final class LocalServer: @unchecked Sendable {
    /// Never change: see the note at the top of the file.
    /// The self-test (SelfTest.swift) serves on a port of its own so a run never shares storage with the real app.
    static let port: UInt16 = SelfTest.isOn ? SelfTest.port : 41739
    static let origin = URL(string: "http://127.0.0.1:\(port)/")!
    /// The only Host header served, and the only Origin header accepted.
    private static let host = "127.0.0.1:\(port)"
    private static let originHeader = "http://127.0.0.1:\(port)"

    // Everything below is touched only on `queue` (`root` also by init).
    private var root: URL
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

    /// Serves another folder from the next request on: a page WebUpdate downloaded. The caller reloads the page.
    func setRoot(_ url: URL) {
        let next = url.standardizedFileURL
        queue.async { self.root = next }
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
            retry(error.localizedDescription)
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
            retry(error.localizedDescription)
        default:
            break
        }
    }

    private func retry(_ reason: String) {
        guard wanted else { return }
        guard attempts < 10 else {
            // Without the server the page never loads; say why now instead of at the 240 s watchdog.
            if SelfTest.isOn { SelfTest.finish("SUITUP-SELFTEST FAIL local server on port \(Self.port): \(reason)", code: 3) }
            return
        }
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

    /// Reads until the end of the request head. Only POST /blob/<token> goes on to read a body.
    private func receive(_ connection: NWConnection, buffer: Data) {
        connection.receive(minimumIncompleteLength: 1, maximumLength: 65_536) { [weak self] data, _, isComplete, error in
            guard let self else {
                connection.cancel()
                return
            }
            var buffer = buffer
            if let data { buffer.append(data) }
            if let end = buffer.range(of: Data("\r\n\r\n".utf8)) {
                let head = buffer.subdata(in: buffer.startIndex..<end.lowerBound)
                self.respond(connection, head: head, rest: buffer.subdata(in: end.upperBound..<buffer.endIndex))
            } else if error != nil || isComplete || buffer.count > 32_768 {
                connection.cancel()
            } else {
                self.receive(connection, buffer: buffer)
            }
        }
    }

    /// `rest` is whatever followed the head in the reads so far: the start of a POST body.
    private func respond(_ connection: NWConnection, head: Data, rest: Data) {
        guard let request = HTTPRequest(head: head) else { return reply(connection, "400 Bad Request") }
        guard request.headers["host"] == Self.host else { return reply(connection, "403 Forbidden") }
        if let origin = request.headers["origin"], origin != Self.originHeader { return reply(connection, "403 Forbidden") }
        if request.target.hasPrefix("/blob/") { return blob(connection, request, rest: rest) }
        let method = request.method
        guard method == "GET" || method == "HEAD" else { return reply(connection, "405 Method Not Allowed") }
        guard let url = file(for: request.target), let body = try? Data(contentsOf: url, options: .mappedIfSafe) else {
            return send(connection, status: "404 Not Found", body: Data("Not found".utf8), type: "text/plain", headOnly: method == "HEAD")
        }
        send(connection, status: "200 OK", body: body, type: Self.mimeType(url.pathExtension), headOnly: method == "HEAD")
    }

    /// GET /blob/<token> answers with the bytes the app offered; POST /blob/<token> brings bytes the app expects.
    /// A valid token is spent by the first request that names it, whatever happens next.
    private func blob(_ connection: NWConnection, _ request: HTTPRequest, rest: Data) {
        let token = String(request.target.dropFirst("/blob/".count))
        switch request.method {
        case "GET":
            guard let data = BlobStore.shared.takeDownload(token) else { return reply(connection, "404 Not Found") }
            send(connection, status: "200 OK", body: data, type: "application/octet-stream", headOnly: false, cache: "no-store")
        case "POST":
            guard let deliver = BlobStore.shared.takeUpload(token) else { return reply(connection, "404 Not Found") }
            guard request.headers["transfer-encoding"] == nil else { return reply(connection, "501 Not Implemented") }
            guard let length = request.headers["content-length"].flatMap(Self.contentLength) else {
                return reply(connection, "411 Length Required")
            }
            guard length <= BlobStore.maxUpload else { return reply(connection, "413 Content Too Large") }
            // More than the body means a second request on this connection; this server answers one.
            guard rest.count <= length else { return reply(connection, "400 Bad Request") }
            let body = UploadBody()
            body.data.reserveCapacity(length)
            body.data.append(rest)
            readBody(connection, body: body, length: length, deliver: deliver)
        default:
            reply(connection, "405 Method Not Allowed")
        }
    }

    /// Reads exactly `length` body bytes, however the reads split them, then answers and hands the bytes over.
    /// The connection closing or failing first drops the upload.
    private func readBody(_ connection: NWConnection, body: UploadBody, length: Int, deliver: @escaping BlobStore.Delivery) {
        let remaining = length - body.data.count
        guard remaining > 0 else {
            reply(connection, "200 OK")
            deliver(body.data)
            return
        }
        connection.receive(minimumIncompleteLength: 1, maximumLength: min(remaining, 1 << 20)) { [weak self] data, _, isComplete, error in
            guard let self, error == nil else {
                connection.cancel()
                return
            }
            if let data { body.data.append(data) }
            if body.data.count < length, isComplete {
                connection.cancel()
                return
            }
            self.readBody(connection, body: body, length: length, deliver: deliver)
        }
    }

    /// A Content-Length value: decimal digits only, at most 10 of them.
    private static func contentLength(_ text: String) -> Int? {
        guard !text.isEmpty, text.utf8.count <= 10, text.utf8.allSatisfy({ (48...57).contains($0) }) else { return nil }
        return Int(text)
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

    /// An empty answer with just a status.
    private func reply(_ connection: NWConnection, _ status: String) {
        send(connection, status: status, body: Data(), type: "text/plain", headOnly: false)
    }

    /// Sends the head and then the body as is (no copy of a large file or PDF into one buffer), and closes.
    private func send(_ connection: NWConnection, status: String, body: Data, type: String, headOnly: Bool, cache: String = "no-cache") {
        let head = "HTTP/1.1 \(status)\r\n"
            + "Content-Type: \(type)\r\n"
            + "Content-Length: \(body.count)\r\n"
            + "Cache-Control: \(cache)\r\n"
            + "X-Content-Type-Options: nosniff\r\n"
            + "Connection: close\r\n\r\n"
        connection.send(content: Data(head.utf8), completion: .contentProcessed { _ in })
        connection.send(content: headOnly || body.isEmpty ? nil : body, contentContext: .finalMessage, isComplete: true, completion: .contentProcessed { _ in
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

/// A request line and headers. Header names are lowercased; a header that decides how the request is read or
/// whether it is allowed (Host, Origin, Content-Length, Transfer-Encoding) may appear once. Folded lines and stray
/// CR or LF are refused.
private struct HTTPRequest {
    let method: String
    let target: String
    let headers: [String: String]

    private static let single: Set<String> = ["host", "origin", "content-length", "transfer-encoding"]

    init?(head: Data) {
        guard let text = String(data: head, encoding: .utf8) else { return nil }
        let lines = text.components(separatedBy: "\r\n")
        guard !lines.contains(where: { $0.contains("\r") || $0.contains("\n") }) else { return nil }
        let parts = lines[0].split(separator: " ", omittingEmptySubsequences: false)
        guard parts.count == 3, !parts[0].isEmpty, !parts[1].isEmpty, parts[2] == "HTTP/1.1" || parts[2] == "HTTP/1.0" else { return nil }
        method = String(parts[0])
        target = String(parts[1])
        var headers: [String: String] = [:]
        for line in lines.dropFirst() {
            guard let first = line.first, first != " ", first != "\t", let colon = line.firstIndex(of: ":") else { return nil }
            let name = line[..<colon].lowercased()
            guard !name.isEmpty, !name.contains(where: { $0 == " " || $0 == "\t" }) else { return nil }
            let value = line[line.index(after: colon)...].trimmingCharacters(in: CharacterSet(charactersIn: " \t"))
            if let earlier = headers[name] {
                guard !Self.single.contains(name) else { return nil }
                headers[name] = earlier + ", " + value
            } else {
                headers[name] = value
            }
        }
        self.headers = headers
    }
}

/// A POST body as it arrives. A class, so appending never copies what came before. Touched only on the server queue.
private final class UploadBody: @unchecked Sendable {
    var data = Data()
}
