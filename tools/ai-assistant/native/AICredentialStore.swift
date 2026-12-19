import Mac50gL10n
import Foundation
import Security
import WebKit

protocol AICredentialStoring {
    func credential(for provider: String) throws -> String?
    func setCredential(_ credential: String, for provider: String) throws
}

struct KeychainAICredentialStore: AICredentialStoring {
    let service: String

    init(bundle: Bundle = .main) {
        service = "\(bundle.bundleIdentifier ?? "com.sunyongqiang.Mac50g").ai-api-key"
    }

    init(service: String) {
        self.service = service
    }

    func credential(for provider: String) throws -> String? {
        var query = baseQuery(provider: provider)
        query[kSecReturnData] = true
        query[kSecMatchLimit] = kSecMatchLimitOne
        var result: CFTypeRef?
        let status = SecItemCopyMatching(query as CFDictionary, &result)
        if status == errSecItemNotFound { return nil }
        guard status == errSecSuccess else { throw KeychainCredentialError(status) }
        guard let data = result as? Data, let value = String(data: data, encoding: .utf8) else {
            throw KeychainCredentialError.invalidData
        }
        return value
    }

    func setCredential(_ credential: String, for provider: String) throws {
        if credential.isEmpty {
            let status = SecItemDelete(baseQuery(provider: provider) as CFDictionary)
            guard status == errSecSuccess || status == errSecItemNotFound else {
                throw KeychainCredentialError(status)
            }
            return
        }
        let data = Data(credential.utf8)
        let query = baseQuery(provider: provider)
        let update: [CFString: Any] = [kSecValueData: data]
        let status = SecItemUpdate(query as CFDictionary, update as CFDictionary)
        if status == errSecItemNotFound {
            var add = query
            add[kSecValueData] = data
            add[kSecAttrAccessible] = kSecAttrAccessibleWhenUnlocked
            let addStatus = SecItemAdd(add as CFDictionary, nil)
            guard addStatus == errSecSuccess else { throw KeychainCredentialError(addStatus) }
        } else if status != errSecSuccess {
            throw KeychainCredentialError(status)
        }
    }

    private func baseQuery(provider: String) -> [CFString: Any] {
        [
            kSecClass: kSecClassGenericPassword,
            kSecAttrService: service,
            kSecAttrAccount: provider,
        ]
    }
}

enum KeychainCredentialError: LocalizedError, Equatable {
    case status(OSStatus)
    case invalidData

    init(_ status: OSStatus) { self = .status(status) }

    var errorDescription: String? {
        switch self {
        case .status(let status):
            return L10n.app("assistant.keychain", status)
        case .invalidData:
            return L10n.app("assistant.invalidKey")
        }
    }
}

@MainActor
final class AICredentialScriptHandler: NSObject, WKScriptMessageHandlerWithReply {
    static let messageName = "mac50gCredentials"
    static let providers: Set<String> = ["deepseek", "openai", "claude"]

    private let store: any AICredentialStoring
    var allowedOrigin: String?

    init(store: any AICredentialStoring = KeychainAICredentialStore()) {
        self.store = store
    }

    func handle(_ body: Any) throws -> Any {
        guard let request = body as? [String: Any],
              let operation = request["operation"] as? String,
              let provider = request["provider"] as? String,
              Self.providers.contains(provider) else {
            throw AICredentialBridgeError.invalidRequest
        }
        switch operation {
        case "read":
            return try store.credential(for: provider) ?? NSNull()
        case "write":
            guard let value = request["value"] as? String else {
                throw AICredentialBridgeError.invalidRequest
            }
            try store.setCredential(value, for: provider)
            return NSNull()
        default:
            throw AICredentialBridgeError.invalidRequest
        }
    }

    func userContentController(
        _ userContentController: WKUserContentController,
        didReceive message: WKScriptMessage,
        replyHandler: @escaping @MainActor @Sendable (Any?, String?) -> Void
    ) {
        guard message.frameInfo.isMainFrame,
              let url = message.frameInfo.request.url,
              Self.origin(of: url) == allowedOrigin else {
            replyHandler(nil, AICredentialBridgeError.untrustedFrame.localizedDescription)
            return
        }
        do {
            replyHandler(try handle(message.body), nil)
        } catch {
            replyHandler(nil, error.localizedDescription)
        }
    }

    static func origin(of url: URL) -> String? {
        guard let scheme = url.scheme, let host = url.host, let port = url.port else { return nil }
        return "\(scheme)://\(host):\(port)"
    }
}

enum AICredentialBridgeError: LocalizedError {
    case invalidRequest
    case untrustedFrame

    var errorDescription: String? {
        switch self {
        case .invalidRequest: return L10n.app("assistant.invalidRequest")
        case .untrustedFrame: return L10n.app("assistant.untrusted")
        }
    }
}

struct AIAssistantSettings: Codable, Equatable {
    let provider: String
    let model: String
    let baseURL: String
    let thinking: Bool
    /// 是否把计算器屏幕截图喂给模型（多模态/视觉模型）。
    let vision: Bool

    enum CodingKeys: String, CodingKey {
        case provider, model, baseURL, thinking, vision
    }

    init(provider: String, model: String, baseURL: String, thinking: Bool, vision: Bool) {
        self.provider = provider
        self.model = model
        self.baseURL = baseURL
        self.thinking = thinking
        self.vision = vision
    }

    init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        provider = try container.decode(String.self, forKey: .provider)
        model = try container.decode(String.self, forKey: .model)
        baseURL = try container.decode(String.self, forKey: .baseURL)
        thinking = try container.decode(Bool.self, forKey: .thinking)
        // 旧版本未持久化 vision，按关闭处理，避免旧配置解码失败。
        vision = try container.decodeIfPresent(Bool.self, forKey: .vision) ?? false
    }
}

protocol AIAssistantSettingsStoring {
    func load() -> AIAssistantSettings?
    func save(_ settings: AIAssistantSettings) throws
}

struct UserDefaultsAIAssistantSettingsStore: AIAssistantSettingsStoring {
    static let key = "aiAssistant.settings.v1"
    let defaults: UserDefaults

    init(defaults: UserDefaults = .standard) { self.defaults = defaults }

    func load() -> AIAssistantSettings? {
        defaults.data(forKey: Self.key).flatMap { try? JSONDecoder().decode(AIAssistantSettings.self, from: $0) }
    }

    func save(_ settings: AIAssistantSettings) throws {
        defaults.set(try JSONEncoder().encode(settings), forKey: Self.key)
    }
}

@MainActor
final class AIAssistantSettingsScriptHandler: NSObject, WKScriptMessageHandlerWithReply {
    static let messageName = "mac50gSettings"
    private let store: any AIAssistantSettingsStoring
    var allowedOrigin: String?

    init(store: any AIAssistantSettingsStoring = UserDefaultsAIAssistantSettingsStore()) {
        self.store = store
    }

    func handle(_ body: Any) throws -> Any {
        guard let request = body as? [String: Any],
              let operation = request["operation"] as? String else {
            throw AICredentialBridgeError.invalidRequest
        }
        if operation == "read" {
            guard let settings = store.load() else { return NSNull() }
            return [
                "provider": settings.provider,
                "model": settings.model,
                "baseURL": settings.baseURL,
                "thinking": settings.thinking,
                "vision": settings.vision,
            ] as [String: Any]
        }
        guard operation == "write", let value = request["value"] as? [String: Any],
              let provider = value["provider"] as? String,
              AICredentialScriptHandler.providers.contains(provider),
              let model = value["model"] as? String,
              let baseURL = value["baseURL"] as? String,
              let thinking = value["thinking"] as? Bool else {
            throw AICredentialBridgeError.invalidRequest
        }
        let vision = value["vision"] as? Bool ?? false
        try store.save(AIAssistantSettings(
            provider: provider, model: model, baseURL: baseURL, thinking: thinking,
            vision: vision
        ))
        return NSNull()
    }

    func userContentController(
        _ userContentController: WKUserContentController,
        didReceive message: WKScriptMessage,
        replyHandler: @escaping @MainActor @Sendable (Any?, String?) -> Void
    ) {
        guard message.frameInfo.isMainFrame,
              let url = message.frameInfo.request.url,
              AICredentialScriptHandler.origin(of: url) == allowedOrigin else {
            replyHandler(nil, AICredentialBridgeError.untrustedFrame.localizedDescription)
            return
        }
        do { replyHandler(try handle(message.body), nil) }
        catch { replyHandler(nil, error.localizedDescription) }
    }
}
