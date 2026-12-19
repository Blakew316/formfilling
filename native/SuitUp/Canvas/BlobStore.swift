// PDF bytes between the app and the page, through LocalServer instead of the message bridge.
//
// App → page: offer(_:) keeps the bytes under a fresh token and only the token crosses the bridge; the page
// fetches GET /blob/<token> (fetchBlob in src/native/bridge.ts). Page → app: the page posts its message with an
// upload id, WebController answers with a token from expect(_:), the page POSTs the bytes to /blob/<token>, and
// LocalServer hands them to the closure expect(_:) was given.
//
// Any local process on the Mac can reach 127.0.0.1:41739, so the token is the only key: 128 random bits, single
// use, valid for 60 s, compared in constant time. Neither tokens nor bytes are ever logged.
import Foundation
import Security
import Synchronization

final class BlobStore: Sendable {
    static let shared = BlobStore()

    static let lifetime = Duration.seconds(60)
    /// Largest upload LocalServer accepts (MAX_BLOB in src/native/bridge.ts).
    static let maxUpload = 200 * 1024 * 1024

    /// Gets an upload's bytes. Called on LocalServer's queue.
    typealias Delivery = @Sendable (Data) -> Void

    private enum Payload: Sendable {
        case download(Data)
        case upload(Delivery)
    }

    private struct Slot: Sendable {
        let token: [UInt8]
        let expires: ContinuousClock.Instant
        let payload: Payload
    }

    private let slots = Mutex<[Slot]>([])

    /// Keeps `data` for one GET. Returns the token, or nil if no random token could be made.
    func offer(_ data: Data) -> String? {
        add(.download(data))
    }

    /// Waits for one POST and passes its body to `deliver`. Returns the token, or nil if no random token could be made.
    func expect(_ deliver: @escaping Delivery) -> String? {
        add(.upload(deliver))
    }

    /// The bytes for a GET, and forgets them. Nil for an unknown, used or expired token.
    func takeDownload(_ token: String) -> Data? {
        guard case .download(let data)? = take(token) else { return nil }
        return data
    }

    /// Where a POST's body goes, and forgets it. Nil for an unknown, used or expired token.
    func takeUpload(_ token: String) -> Delivery? {
        guard case .upload(let deliver)? = take(token) else { return nil }
        return deliver
    }

    private func add(_ payload: Payload) -> String? {
        var token = [UInt8](repeating: 0, count: 16)
        guard SecRandomCopyBytes(kSecRandomDefault, token.count, &token) == errSecSuccess else { return nil }
        let now = ContinuousClock.now
        let slot = Slot(token: token, expires: now.advanced(by: Self.lifetime), payload: payload)
        slots.withLock { list in
            list.removeAll { $0.expires <= now }
            list.append(slot)
        }
        // Drop the bytes even if nobody comes for them.
        DispatchQueue.global(qos: .utility).asyncAfter(deadline: .now() + .seconds(61)) { [weak self] in
            self?.purge()
        }
        return Self.hex(token)
    }

    /// Removes and returns the slot for `token`. A token used with the wrong method is spent all the same.
    private func take(_ token: String) -> Payload? {
        guard let wanted = Self.bytes(token) else { return nil }
        let now = ContinuousClock.now
        return slots.withLock { list -> Payload? in
            list.removeAll { $0.expires <= now }
            // Every byte of every slot is compared, so the time taken says nothing about how close a guess was.
            var found: Int?
            for index in list.indices {
                var difference: UInt8 = 0
                for i in 0..<16 { difference |= list[index].token[i] ^ wanted[i] }
                if difference == 0 { found = index }
            }
            guard let found else { return nil }
            return list.remove(at: found).payload
        }
    }

    private func purge() {
        let now = ContinuousClock.now
        slots.withLock { list in list.removeAll { $0.expires <= now } }
    }

    private static let digits = Array("0123456789abcdef".utf8)

    private static func hex(_ bytes: [UInt8]) -> String {
        var out: [UInt8] = []
        out.reserveCapacity(bytes.count * 2)
        for byte in bytes {
            out.append(digits[Int(byte >> 4)])
            out.append(digits[Int(byte & 0x0f)])
        }
        return String(decoding: out, as: UTF8.self)
    }

    /// The 16 bytes of a token written as 32 lowercase hex digits, or nil for anything else.
    private static func bytes(_ token: String) -> [UInt8]? {
        let text = Array(token.utf8)
        guard text.count == 32 else { return nil }
        var out = [UInt8](repeating: 0, count: 16)
        for i in 0..<16 {
            guard let high = nibble(text[2 * i]), let low = nibble(text[2 * i + 1]) else { return nil }
            out[i] = high << 4 | low
        }
        return out
    }

    private static func nibble(_ c: UInt8) -> UInt8? {
        switch c {
        case 48...57: c - 48
        case 97...102: c - 87
        default: nil
        }
    }
}
