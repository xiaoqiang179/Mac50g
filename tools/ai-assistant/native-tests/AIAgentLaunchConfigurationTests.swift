import XCTest
@testable import Mac50gAIAssistant

final class AIAgentLaunchConfigurationTests: XCTestCase {
    func testParsesOnlyLoopbackSidecarHandshake() {
        XCTAssertEqual(
            AIAgentLaunchConfiguration.serverURL(
                from: "MAC50G_AGENT_URL=http://127.0.0.1:43123"
            )?.absoluteString,
            "http://127.0.0.1:43123"
        )
        XCTAssertNil(AIAgentLaunchConfiguration.serverURL(from: "http://127.0.0.1:43123"))
        XCTAssertNil(AIAgentLaunchConfiguration.serverURL(
            from: "MAC50G_AGENT_URL=http://localhost:43123"
        ))
        XCTAssertNil(AIAgentLaunchConfiguration.serverURL(
            from: "MAC50G_AGENT_URL=https://127.0.0.1:43123"
        ))
    }

    func testExplicitLaunchArtifactsTakePriority() throws {
        let root = FileManager.default.temporaryDirectory
            .appendingPathComponent(UUID().uuidString, isDirectory: true)
        let agent = root.appendingPathComponent("agent.js")
        let mcp = root.appendingPathComponent("mcp.js")
        let web = root.appendingPathComponent("web", isDirectory: true)
        try FileManager.default.createDirectory(at: web, withIntermediateDirectories: true)
        try Data().write(to: agent)
        try Data().write(to: mcp)
        defer { try? FileManager.default.removeItem(at: root) }

        let resolved = try AIAgentLaunchConfiguration.resolve(environment: [
            "MAC50G_NODE": "/bin/sh",
            "MAC50G_AGENT_ENTRY": agent.path,
            "MAC50G_MCP_ENTRY": mcp.path,
            "MAC50G_WEB_DIST": web.path,
        ])
        XCTAssertEqual(resolved.nodeURL.path, "/bin/sh")
        XCTAssertEqual(resolved.agentEntryURL, agent)
        XCTAssertEqual(resolved.mcpEntryURL, mcp)
        XCTAssertEqual(resolved.webDistURL, web)
    }

    func testFindsWebBuildInAssistantDirectory() throws {
        let root = FileManager.default.temporaryDirectory
            .appendingPathComponent(UUID().uuidString, isDirectory: true)
        let web = root.appendingPathComponent("tools/ai-assistant/web/dist", isDirectory: true)
        try FileManager.default.createDirectory(at: web, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: root) }

        let resolved = try AIAgentLaunchConfiguration.resolve(
            environment: [
                "MAC50G_NODE": "/bin/sh",
                "MAC50G_AGENT_ENTRY": "/bin/sh",
                "MAC50G_MCP_ENTRY": "/bin/sh",
            ],
            currentDirectoryURL: root
        )
        XCTAssertEqual(resolved.webDistURL.path, web.path)
    }
}
