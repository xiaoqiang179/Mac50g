import Darwin
import Foundation
import Testing
@testable import Mac50gAIAssistant

@MainActor
struct AgentSandboxLinkTests {
    private final class Probe: AgentSandboxDevice {
        var onDocument: (() -> Void)?
        var calls = 0
        var stops = 0

        func call(_ arguments: Data) async throws -> Data {
            calls += 1
            if String(decoding: arguments, as: UTF8.self).contains("reject") {
                throw AgentSandboxFailure("testFailure", beforeDispatch: true)
            }
            if String(decoding: arguments, as: UTF8.self).contains("document") {
                onDocument?()
                return Data(#"{"opened":true,"retired":true}"#.utf8)
            }
            if String(decoding: arguments, as: UTF8.self).contains("hold") {
                try await Task.sleep(for: .seconds(5))
            }
            return Data(#"{"role":"sandbox"}"#.utf8)
        }

        func stop() { stops += 1 }
    }

    @Test
    func privateMCPChecksInitializationOwnershipAndCancellationBeforeAnotherKey() async throws {
        let process = Process()
        let device = Probe()
        let link = try AgentSandboxLink(device: device, process: process)
        defer { link.stop() }
        let client = try #require(process.standardInput as? FileHandle)
        func write(_ line: String) throws {
            try client.write(contentsOf: Data((line + "\n").utf8))
        }
        func response() async throws -> String {
            let data = try await Task.detached {
                var descriptor = pollfd(fd: client.fileDescriptor, events: Int16(POLLIN), revents: 0)
                guard poll(&descriptor, 1, 2000) > 0 else { throw AgentSandboxFailure("timeout") }
                var bytes = [UInt8](repeating: 0, count: 16_384)
                let count = recv(client.fileDescriptor, &bytes, 16_384, 0)
                return Data(bytes.prefix(max(0, count)))
            }.value
            return String(decoding: data, as: UTF8.self)
        }
        func call(_ id: Int, _ name: String, _ action: String) throws {
            try write(#"{"jsonrpc":"2.0","id":\#(id),"method":"tools/call","params":{"name":"\#(name)","arguments":{"action":"\#(action)"}}}"#)
        }
        try call(0, "sandbox", "start")
        #expect(try await response().contains("-32601"))
        try write(#"{"jsonrpc":"2.0","id":1,"method":"initialize"}"#)
        #expect(try await response().contains("Mac50g-Sandbox"))
        try write(#"{"jsonrpc":"2.0","method":"notifications/initialized"}"#)
        try call(2, "press_keys", "start")
        #expect(try await response().contains("-32602"))
        #expect(device.calls == 0)
        try call(3, "sandbox", "hold")
        for _ in 0..<100 where device.calls == 0 { try await Task.sleep(for: .milliseconds(5)) }
        try call(4, "sandbox", "start")
        let busy = try await response()
        #expect(busy.contains("busy") && busy.contains(#""inputSent":false"#))
        try write(#"{"jsonrpc":"2.0","method":"notifications/cancelled","params":{"requestId":3}}"#)
        let cancelled = try await response()
        #expect(cancelled.contains("cancelled") && !cancelled.contains("inputSent"))
        try call(5, "sandbox", "start")
        #expect(try await response().contains("structuredContent"))
        #expect(device.calls == 2)
        try call(6, "sandbox", "reject")
        let rejection = try await response()
        #expect(rejection.contains("testFailure") && rejection.contains(#""inputSent":false"#))
        try call(6, "sandbox", "start")
        #expect(try await response().isEmpty)
        #expect(device.calls == 3)
        #expect(device.stops == 1)
    }

    @Test
    func retiringDocumentLinkCompletesItsLastReplyAndRejectsNewWork() async throws {
        let process = Process()
        let device = Probe()
        let link = try AgentSandboxLink(device: device, process: process)
        defer { link.stop() }
        var finished = false
        device.onDocument = { [weak link] in link?.retireAfterReply { finished = true } }
        let client = try #require(process.standardInput as? FileHandle)
        let request = """
        {"jsonrpc":"2.0","id":1,"method":"initialize"}
        {"jsonrpc":"2.0","method":"notifications/initialized"}
        {"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"sandbox","arguments":{"action":"document"}}}

        """
        try client.write(contentsOf: Data(request.utf8))
        var response = Data()
        for _ in 0..<200 where !String(decoding: response, as: UTF8.self).contains("\"opened\":true") {
            try await Task.sleep(for: .milliseconds(5))
            var bytes = [UInt8](repeating: 0, count: 4096)
            let count = recv(client.fileDescriptor, &bytes, bytes.count, MSG_DONTWAIT)
            if count > 0 { response.append(contentsOf: bytes.prefix(count)) }
        }
        #expect(String(decoding: response, as: UTF8.self).contains("\"opened\":true"))
        #expect(!finished)
        let stale = #"{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"sandbox","arguments":{"action":"start"}}}"#
        try client.write(contentsOf: Data((stale + "\n").utf8))
        try client.close()
        for _ in 0..<100 where !finished { try await Task.sleep(for: .milliseconds(5)) }
        #expect(finished)
        #expect(device.calls == 1)
        #expect(device.stops == 1)
    }

    @Test
    func disconnectStopsEvenAnUnusedLink() async throws {
        let process = Process()
        let device = Probe()
        let link = try AgentSandboxLink(device: device, process: process)
        try (process.standardInput as? FileHandle)?.close()
        for _ in 0..<100 where device.stops == 0 { try await Task.sleep(for: .milliseconds(5)) }
        #expect(device.calls == 0)
        #expect(device.stops == 1)
        link.stop()
        #expect(device.stops == 1)
    }
}
