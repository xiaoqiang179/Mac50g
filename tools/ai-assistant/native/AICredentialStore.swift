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
    enum API: String, Codable { case responses, chat, messages }
    enum Effort: String, Codable { case low, medium, high }
    struct Budget: Codable, Equatable {
        let maxCalls: Int?
        let maxTokens: Int?
        let timeoutMs: Int?
    }

    let provider: String
    let model: String
    let baseURL: String
    /// Whether model requests may include images.
    let vision: Bool
    var api: API?
    var stream: Bool?
    var reasoningEffort: Effort?
    var maxOutputTokens: Int?
    var budget: Budget?

    // Keep credentials, capability receipts, approvals and the obsolete thinking switch out of preferences.
    enum CodingKeys: String, CodingKey {
        case provider, model, baseURL, vision, stream, reasoningEffort, maxOutputTokens, budget
        case api = "protocol"
    }

    init(provider: String, model: String, baseURL: String, vision: Bool) {
        self.provider = provider
        self.model = model
        self.baseURL = baseURL
        self.vision = vision
    }

    init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        provider = try container.decode(String.self, forKey: .provider)
        model = try container.decode(String.self, forKey: .model)
        baseURL = try container.decode(String.self, forKey: .baseURL)
        // Older versions omitted vision. Default it to off so their configurations still decode.
        vision = try container.decodeIfPresent(Bool.self, forKey: .vision) ?? false
        api = try container.decodeIfPresent(API.self, forKey: .api)
        stream = try container.decodeIfPresent(Bool.self, forKey: .stream)
        reasoningEffort = try container.decodeIfPresent(Effort.self, forKey: .reasoningEffort)
        maxOutputTokens = try container.decodeIfPresent(Int.self, forKey: .maxOutputTokens)
        budget = try container.decodeIfPresent(Budget.self, forKey: .budget)
        let limits = [maxOutputTokens, budget?.maxCalls, budget?.maxTokens, budget?.timeoutMs]
        guard limits.compactMap({ $0 }).allSatisfy({ $0 > 0 }) else {
            throw AICredentialBridgeError.invalidRequest
        }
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
            return try JSONSerialization.jsonObject(with: JSONEncoder().encode(settings))
        }
        guard operation == "write", let value = request["value"] as? [String: Any],
              JSONSerialization.isValidJSONObject(value),
              let data = try? JSONSerialization.data(withJSONObject: value),
              let settings = try? JSONDecoder().decode(AIAssistantSettings.self, from: data),
              AICredentialScriptHandler.providers.contains(settings.provider) else {
            throw AICredentialBridgeError.invalidRequest
        }
        try store.save(settings)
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
