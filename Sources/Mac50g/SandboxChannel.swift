import Darwin
import Foundation
import os

/// One private, full-duplex connection. There is no filesystem address, listener or reconnect path.
final class SandboxChannel: Sendable {
    private let file: FileHandle
    private let queue = DispatchQueue(label: "Mac50g.SandboxChannel")
    // The boot frame can carry a 2 MiB ROM and a 2.51 MiB v3 snapshot, both encoded as Base64.
    private static let maximumFrame = 8 << 20

    static func pair() throws -> (parent: SandboxChannel, child: FileHandle) {
        var pair = [Int32](repeating: -1, count: 2)
        guard socketpair(AF_UNIX, SOCK_STREAM, 0, &pair) == 0 else { throw SandboxError.disconnected }
        let parent = FileHandle(fileDescriptor: pair[0], closeOnDealloc: true)
        let child = FileHandle(fileDescriptor: pair[1], closeOnDealloc: true)
        // Only the explicit stdin duplication may cross exec. A leaked peer would mask parent death.
        guard fcntl(pair[0], F_SETFD, FD_CLOEXEC) == 0,
              fcntl(pair[1], F_SETFD, FD_CLOEXEC) == 0 else { throw SandboxError.disconnected }
        return (try SandboxChannel(parent, timeout: 5), child)
    }

    init(_ file: FileHandle, timeout: Int = 0) throws {
        self.file = file
        let fd = file.fileDescriptor
        var enabled: Int32 = 1
        guard setsockopt(fd, SOL_SOCKET, SO_NOSIGPIPE, &enabled, socklen_t(MemoryLayout<Int32>.size)) == 0 else {
            throw SandboxError.disconnected
        }
        // The child may wait indefinitely between turns. Bound both directions of every app request.
        if timeout > 0 {
            var value = timeval(tv_sec: timeout, tv_usec: 0)
            let size = socklen_t(MemoryLayout<timeval>.size)
            guard setsockopt(fd, SOL_SOCKET, SO_RCVTIMEO, &value, size) == 0,
                  setsockopt(fd, SOL_SOCKET, SO_SNDTIMEO, &value, size) == 0 else { throw SandboxError.disconnected }
        }
    }

    func disconnect() {
        // Wake a blocked read without closing a descriptor still in use by the I/O queue.
        shutdown(file.fileDescriptor, SHUT_RDWR)
    }

    func hasInput(waitMilliseconds: Int32 = 0) throws -> Bool {
        var descriptor = pollfd(fd: file.fileDescriptor, events: Int16(POLLIN), revents: 0)
        let ready = poll(&descriptor, 1, waitMilliseconds)
        if ready < 0 && errno != EINTR { throw SandboxError.disconnected }
        return ready > 0
    }

    func exchange<T: Encodable & Sendable, U: Decodable & Sendable>(
        _ request: T, interrupt: SandboxRequest? = nil
    ) async throws -> U {
        let cancelled = OSAllocatedUnfairLock(initialState: false)
        return try await withTaskCancellationHandler {
            try await queued {
                try self.send(request)
                if let interrupt {
                    // Keep both frames on the same writer. Cancellation cannot split a frame or pass a later key.
                    let deadline = ContinuousClock.now + .seconds(5)
                    while try !self.hasInput(waitMilliseconds: 10) {
                        guard ContinuousClock.now < deadline else { throw SandboxError.disconnected }
                        if cancelled.withLock({ $0 }) {
                            try self.send(interrupt)
                            break
                        }
                    }
                }
                return try self.receive()
            }
        } onCancel: {
            cancelled.withLock { $0 = true }
        }
    }

    func next<T: Decodable & Sendable>() async throws -> T {
        try await queued { try self.receive() }
    }

    private func queued<T: Sendable>(_ io: @Sendable @escaping () throws -> T) async throws -> T {
        try await withCheckedThrowingContinuation { continuation in
            queue.async { continuation.resume(with: Result(catching: io)) }
        }
    }

    func send<T: Encodable>(_ message: T) throws {
        let encoder = JSONEncoder()
        encoder.outputFormatting = .withoutEscapingSlashes
        let data = try encoder.encode(message)
        guard data.count <= Self.maximumFrame else { throw SandboxError.invalidFrame }
        var length = UInt32(data.count).bigEndian
        try file.write(contentsOf: withUnsafeBytes(of: &length) { Data($0) })
        try file.write(contentsOf: data)
    }

    private func receive<T: Decodable>() throws -> T {
        let header = try readExactly(4)
        let count = header.reduce(0) { ($0 << 8) | Int($1) }
        guard (1...Self.maximumFrame).contains(count) else { throw SandboxError.invalidFrame }
        return try JSONDecoder().decode(T.self, from: readExactly(count))
    }

    private func readExactly(_ count: Int) throws -> Data {
        var data = Data()
        while data.count < count {
            guard let chunk = try file.read(upToCount: count - data.count), !chunk.isEmpty else {
                throw SandboxError.disconnected
            }
            data.append(chunk)
        }
        return data
    }
}
