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
                "vision": true,
            ] as [String: Any],
        ])
        XCTAssertEqual(store.value, AIAssistantSettings(
            provider: "claude", model: "sonnet", baseURL: "", vision: true
        ))
        let result = try XCTUnwrap(handler.handle(["operation": "read"]) as? [String: Any])
        XCTAssertEqual(result["provider"] as? String, "claude")
        XCTAssertNil(result["thinking"])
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

    func testLegacySettingsIgnoreThinkingAndPreservePreferencesOnSave() throws {
        // Use a separate test domain to avoid personal settings and the real keychain.
        let suite = "AICredentialScriptHandlerTests.\(UUID().uuidString)"
        let defaults = try XCTUnwrap(UserDefaults(suiteName: suite))
        defer { defaults.removePersistentDomain(forName: suite) }
        let key = UserDefaultsAIAssistantSettingsStore.key
        let store = UserDefaultsAIAssistantSettingsStore(defaults: defaults)
        let handler = AIAssistantSettingsScriptHandler(store: store)
        let expected = AIAssistantSettings(
            provider: "deepseek", model: "deepseek-v4-flash",
            baseURL: "https://example.invalid/v1", vision: true
        )
        for thinking in [false, true, nil] {
            var legacy: [String: Any] = [
                "provider": expected.provider, "model": expected.model,
                "baseURL": expected.baseURL, "vision": expected.vision,
            ]
            if let thinking { legacy["thinking"] = thinking }
            let original = try JSONSerialization.data(withJSONObject: legacy)
            defaults.set(original, forKey: key)
            let result = try XCTUnwrap(handler.handle(["operation": "read"]) as? [String: Any])
            XCTAssertEqual(result["provider"] as? String, expected.provider)
            XCTAssertEqual(result["model"] as? String, expected.model)
            XCTAssertEqual(result["baseURL"] as? String, expected.baseURL)
            XCTAssertEqual(result["vision"] as? Bool, expected.vision)
            XCTAssertNil(result["thinking"])
            XCTAssertEqual(defaults.data(forKey: key), original)

            // Older pages can send legacy fields. Persist only current nonsensitive preferences.
            legacy["apiKey"] = "test-only"
            _ = try handler.handle(["operation": "write", "value": legacy])
            let saved = try XCTUnwrap(defaults.data(forKey: key))
            let payload = try XCTUnwrap(JSONSerialization.jsonObject(with: saved) as? [String: Any])
            XCTAssertEqual(Set(payload.keys), ["provider", "model", "baseURL", "vision"])
            XCTAssertEqual(store.load(), expected)
        }
    }

    func testLegacySettingsWithoutVisionOrThinkingDecode() throws {
        let bytes = Data(#"{"provider":"openai","model":"test","baseURL":""}"#.utf8)
        let settings = try JSONDecoder().decode(AIAssistantSettings.self, from: bytes)
        XCTAssertFalse(settings.vision)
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
