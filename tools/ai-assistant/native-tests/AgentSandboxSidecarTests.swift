import Darwin
import Foundation
import Testing
@testable import Mac50gAIAssistant

@MainActor
struct AgentSandboxSidecarTests {
    private final class Probe: AgentSandboxDevice {
        var starts = 0
        var stops = 0
        let frame: [String: Any]

        init(frame: [String: Any]) { self.frame = frame }

        func call(_ arguments: Data) async throws -> Data {
            let request = try #require(JSONSerialization.jsonObject(with: arguments) as? [String: Any])
            if request["action"] as? String == "close" { return Data("{}".utf8) }
            try #require(request["action"] as? String == "start")
            starts += 1
            var reply = frame
            reply["conversation"] = request["conversation"]
            reply["task"] = request["task"]
            return try JSONSerialization.data(withJSONObject: reply)
        }

        func stop() { stops += 1 }
    }

    // The isolated loopback provider can request private exploration, never foreground delivery.
    private static let fixture = #"""
    import http from 'node:http';
    import net from 'node:net';
    import { renameSync, writeFileSync } from 'node:fs';
    import { PrivateROM } from './tools/packages/mac50g-agent/dist/test/sandbox-fixture.js';
    const dir = process.argv[1];
    const frame = await new PrivateROM().call({action:'start', conversation:'test', task:1});
    let turn = 0;
    const provider = http.createServer(async (req, res) => {
      if (req.headers['x-mac50g-window'] || req.headers['x-mac50g-client']) process.exit(4);
      if (req.method === 'GET' && req.url === '/models') {
        res.writeHead(200, {'Content-Type':'application/json'});
        return res.end(JSON.stringify({data:[{id:'synthetic-test-model',
          capabilities:{reasoning:true, tools:true, vision:true, stream:true}}]}));
      }
      let body = '';
      for await (const chunk of req) body += chunk;
      const {messages, tools} = JSON.parse(body);
      if (++turn > 3 || !tools) process.exit(2);
      const name = ['start_sandbox', 'return_to_foreground'][turn - 1];
      if (name && !tools.some(t => t.function.name === name)) process.exit(5);
      if (turn === 2 && !JSON.stringify(messages).includes('1: 5')) process.exit(6);
      const args = turn === 1 ? {source:'clean'} : {};
      const call = {index:0, id:'t' + turn, type:'function', function:{name, arguments:JSON.stringify(args)}};
      const delta = name ? {tool_calls:[call]} : {content:'Explored privately. No foreground action taken.'};
      res.writeHead(200, {'Content-Type':'text/event-stream'});
      for (const choice of [{delta}, {delta:{}, finish_reason:name ? 'tool_calls' : 'stop'}]) {
        res.write('data: ' + JSON.stringify({choices:[{index:0,...choice}]}) + '\n\n');
      }
      res.end('data: [DONE]\n\n');
    });
    net.createServer(() => process.exit(3)).listen(dir + '/foreground.sock', () => {
      provider.listen(0, '127.0.0.1', () => {
        writeFileSync(dir + '/config', JSON.stringify({port:provider.address().port, frame}), {flag:'wx'});
        renameSync(dir + '/config', dir + '/ready');
      });
    });
    process.stdin.resume().once('end', () => process.exit());
    """#

    // Only inspect this test process's direct children. The HTTP port can close before Node exits.
    private func children() -> Set<pid_t> {
        var ids = [pid_t](repeating: 0, count: 64)
        _ = proc_listchildpids(getpid(), &ids, Int32(ids.count * MemoryLayout<pid_t>.stride))
        return Set(ids.filter { $0 > 1 })
    }

    @Test(.enabled(if: ProcessInfo.processInfo.environment["MAC50G_SIDECAR_TEST_DIR"]?.isEmpty == false))
    func launchBuiltSidecarAndReadSandboxThroughInheritedSocket() async throws {
        let environment = ProcessInfo.processInfo.environment
        let directory = try #require(environment["MAC50G_SIDECAR_TEST_DIR"])
        try #require(directory.wholeMatch(of: #//(?:private/)?tmp/m50sc-[a-zA-Z0-9_-]{6,}/#) != nil)
        var info = stat()
        try #require(lstat(directory, &info) == 0)
        try #require(info.st_uid == geteuid() && info.st_mode == (S_IFDIR | 0o700))
        // The production launcher inherits its environment. Require isolated data paths before it can run.
        try #require(environment["MAC50G_AGENT_LOG_DIR"] == directory + "/logs")
        try #require(environment["MAC50G_ORIGINAL_DB"] == directory + "/missing.sqlite")
        let files = FileManager.default
        try #require(try files.contentsOfDirectory(atPath: directory).isEmpty)
        let tools = URL(fileURLWithPath: #filePath).deletingLastPathComponent()
            .deletingLastPathComponent().deletingLastPathComponent()
        let launch = try AIAgentLaunchConfiguration.resolve()
        try #require(launch.agentEntryURL.path == tools.appendingPathComponent("packages/mac50g-agent/dist/src/index.js").path)
        try #require(launch.mcpEntryURL.path == tools.appendingPathComponent("packages/mac50g-mcp/dist/src/index.js").path)
        try #require(launch.webDistURL.path == tools.appendingPathComponent("ai-assistant/web/dist").path)
        let fixture = Process()
        fixture.executableURL = launch.nodeURL
        fixture.currentDirectoryURL = tools.deletingLastPathComponent()
        fixture.arguments = ["--input-type=module", "-e", Self.fixture, directory]
        fixture.environment = [:]
        let parent = Pipe()
        fixture.standardInput = parent
        try fixture.run()
        defer {
            try? parent.fileHandleForWriting.close()
            if fixture.isRunning { fixture.terminate() }
            fixture.waitUntilExit()
        }
        let ready = URL(fileURLWithPath: directory + "/ready")
        let deadline = ContinuousClock.now + .seconds(10)
        while !files.fileExists(atPath: ready.path) {
            try #require(fixture.isRunning && ContinuousClock.now < deadline)
            try await Task.sleep(for: .milliseconds(25))
        }
        let config = try #require(JSONSerialization.jsonObject(with: Data(contentsOf: ready)) as? [String: Any])
        let port = try #require(config["port"] as? Int)
        let device = Probe(frame: try #require(config["frame"] as? [String: Any]))
        let sidecar = AIAgentSidecar()
        sidecar.sandboxDevice = device
        var failure: Error?
        sidecar.onFailure = { failure = $0 }
        let existing = children()
        sidecar.start(controlSocketPath: directory + "/foreground.sock")
        defer { sidecar.stop() }
        let startup = ContinuousClock.now + .seconds(12)
        while sidecar.serverURL == nil && ContinuousClock.now < startup {
            if let failure { throw failure }
            try await Task.sleep(for: .milliseconds(25))
        }
        let url = try #require(sidecar.serverURL)
        let launched = children().subtracting(existing)
        try #require(launched.count == 1)
        let pid = try #require(launched.first)
        let session = URLSession(configuration: .ephemeral)
        defer { session.invalidateAndCancel() }
        let healthURL = url.appendingPathComponent("api/health")
        let (health, _) = try await session.data(from: healthURL)
        #expect(try JSONDecoder().decode([String: Bool].self, from: health) == ["ok": true, "sandbox": true])
        let (page, _) = try await session.data(from: url)
        #expect(try page == Data(contentsOf: launch.webDistURL.appendingPathComponent("index.html")))
        #expect(device.starts == 0)

        let secret = try #require(sidecar.windowToken).uuidString.lowercased()
        func post(_ path: String) async throws -> (Data, URLResponse) {
            var request = URLRequest(url: url.appendingPathComponent(path), timeoutInterval: 20)
            request.httpMethod = "POST"
            request.setValue("application/json", forHTTPHeaderField: "Content-Type")
            request.setValue("assistant", forHTTPHeaderField: "X-Mac50g-Client")
            request.setValue(secret, forHTTPHeaderField: "X-Mac50g-Window")
            request.httpBody = try JSONSerialization.data(withJSONObject: [
                "language": "en", "provider": "openai", "apiKey": "fixture", "intent": "Investigate privately.",
                "model": "synthetic-test-model", "protocol": "chat", "vision": true,
                "baseURL": "http://127.0.0.1:\(port)",
            ] as [String: Any])
            return try await session.data(for: request)
        }
        let (_, discovery) = try await post("api/models")
        try #require((discovery as? HTTPURLResponse)?.statusCode == 200)
        let (data, response) = try await post("api/run")
        #expect((response as? HTTPURLResponse)?.statusCode == 200)
        let events = try String(decoding: data, as: UTF8.self).split(separator: "\n").map {
            try #require(JSONSerialization.jsonObject(with: Data($0.dropFirst(6).utf8)) as? [String: Any])
        }
        #expect(!events.contains { $0["type"] as? String == "confirmation" })
        let result = try #require(events.last?["result"] as? [String: Any])
        let calls = events.filter { $0["type"] as? String == "tool_start" }
        #expect(calls.compactMap { $0["name"] as? String } == ["start_sandbox", "return_to_foreground"])
        #expect(result["status"] as? String == "partial")
        #expect(result["verified"] as? Bool == false)
        #expect(result["answerDelivered"] as? Bool == false)
        #expect(result["sandbox"] == nil)
        #expect(result["handoff"] == nil)
        #expect(result["keys"] as? [String] == [])
        #expect(device.starts == 1 && fixture.isRunning)
        sidecar.stop()
        #expect(device.stops == 1 && sidecar.serverURL == nil && sidecar.windowToken == nil)
        let shutdown = ContinuousClock.now + .seconds(5)
        while kill(pid, 0) == 0 && ContinuousClock.now < shutdown {
            try await Task.sleep(for: .milliseconds(50))
        }
        let reaped = kill(pid, 0) == -1 && errno == ESRCH
        #expect(reaped, "The stopped Node sidecar is still present.")
        #expect(fixture.isRunning)
    }
}
