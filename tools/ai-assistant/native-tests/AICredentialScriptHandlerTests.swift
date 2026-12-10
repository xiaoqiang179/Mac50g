import XCTest
@testable import Mac50gAIAssistant

@MainActor
final class AICredentialScriptHandlerTests: XCTestCase {
    func testReadsWritesAndDeletesProviderCredential() throws {
        let store = MemoryCredentialStore(values: ["openai": "old-key"])
        let handler = AICredentialScriptHandler(store: store)

        XCTAssertEqual(
            try handler.handle(["operation": "read", "provider": "openai"]) as? String,
            "old-key"
        )
        _ = try handler.handle([
            "operation": "write", "provider": "openai", "value": "new-key",
        ])
        XCTAssertEqual(store.values["openai"], "new-key")
        _ = try handler.handle([
            "operation": "write", "provider": "openai", "value": "",
        ])
        XCTAssertNil(store.values["openai"])
    }

    func testRejectsUnknownProviderAndOperation() {
        let handler = AICredentialScriptHandler(store: MemoryCredentialStore())
        XCTAssertThrowsError(try handler.handle([
            "operation": "read", "provider": "unknown",
        ]))
        XCTAssertThrowsError(try handler.handle([
            "operation": "delete", "provider": "openai",
        ]))
    }

    func testAssistantSettingsBridgeRoundTripsNonSecretPreferences() throws {
        let store = MemorySettingsStore()
        let handler = AIAssistantSettingsScriptHandler(store: store)
        _ = try handler.handle([
            "operation": "write",
            "value": [
                "provider": "claude", "model": "sonnet", "baseURL": "",
                "thinking": true, "vision": true,
            ] as [String: Any],
        ])
        XCTAssertEqual(store.value, AIAssistantSettings(
            provider: "claude", model: "sonnet", baseURL: "", thinking: true, vision: true
        ))
        let result = try XCTUnwrap(handler.handle(["operation": "read"]) as? [String: Any])
        XCTAssertEqual(result["provider"] as? String, "claude")
        XCTAssertEqual(result["thinking"] as? Bool, true)
        XCTAssertEqual(result["vision"] as? Bool, true)
        XCTAssertNil(result["apiKey"])
    }

    func testAssistantSettingsDefaultsVisionWhenAbsent() throws {
        let store = MemorySettingsStore()
        let handler = AIAssistantSettingsScriptHandler(store: store)
        _ = try handler.handle([
            "operation": "write",
            "value": [
                "provider": "openai", "model": "gpt-4o", "baseURL": "",
                "thinking": false,
            ] as [String: Any],
        ])
        XCTAssertEqual(store.value?.vision, false)
    }
}

private final class MemoryCredentialStore: AICredentialStoring {
    var values: [String: String]

    init(values: [String: String] = [:]) { self.values = values }

    func credential(for provider: String) throws -> String? { values[provider] }

    func setCredential(_ credential: String, for provider: String) throws {
        values[provider] = credential.isEmpty ? nil : credential
    }
}

private final class MemorySettingsStore: AIAssistantSettingsStoring {
    var value: AIAssistantSettings?
    func load() -> AIAssistantSettings? { value }
    func save(_ settings: AIAssistantSettings) throws { value = settings }
}
