import Foundation

public enum LanguagePreference: String, CaseIterable, Sendable {
    case system
    case simplifiedChinese = "zh-Hans"
    case english = "en"

    func resolve(preferred: [String]) -> String {
        guard self == .system else { return rawValue }
        return Bundle.preferredLocalizations(from: ["en", "zh-Hans"], forPreferences: preferred).first ?? "en"
    }
}

public enum L10n {
    public static let didChange = Notification.Name("Mac50gLanguageDidChange")
    private static let defaultsKey = "Mac50gInterfaceLanguage"

    private static var stored: LanguagePreference {
        LanguagePreference(rawValue: UserDefaults.standard.string(forKey: defaultsKey) ?? "") ?? .system
    }

    @MainActor public static var preference: LanguagePreference {
        get { stored }
        set {
            guard stored != newValue else { return }
            if newValue == .system {
                UserDefaults.standard.removeObject(forKey: defaultsKey)
            } else {
                UserDefaults.standard.set(newValue.rawValue, forKey: defaultsKey)
            }
            NotificationCenter.default.post(name: didChange, object: nil)
        }
    }

    // AppKit language and region are independent. Override only app translations and leave AppleLanguages alone.
    private static let systemLanguage = LanguagePreference.system.resolve(preferred: Locale.preferredLanguages)
    public static var language: String {
        let value = stored
        return value == .system ? systemLanguage : value.rawValue
    }

    // The installed app reads its main bundle. SwiftPM launches read the generated module bundle.
    static let resources: Bundle = Bundle.main.bundleURL.pathExtension == "app" ? .main : .module
    private static let bundles: [String: Bundle] = {
        var result: [String: Bundle] = [:]
        for code in ["en", "zh-Hans"] {
            if let path = resources.path(forResource: code, ofType: "lproj") {
                result[code] = Bundle(path: path)
            }
        }
        return result
    }()

    static func text(_ key: String, table: String, language: String, arguments: [CVarArg]) -> String {
        func value(_ code: String) -> String? {
            guard let string = bundles[code]?.localizedString(forKey: key, value: nil, table: table),
                  string != key else { return nil }
            return string
        }
        guard let format = value(language) ?? value("en") else {
            assertionFailure("Missing localization: \(table).\(key)")
            return "Mac50g"
        }
        return arguments.isEmpty ? format : String(format: format, locale: Locale.current, arguments: arguments)
    }

    public static func app(_ key: String, _ arguments: CVarArg...) -> String {
        text(key, table: "Localizable", language: language, arguments: arguments)
    }

    public static func printer(_ key: String, _ arguments: CVarArg...) -> String {
        text(key, table: "Printer", language: language, arguments: arguments)
    }

    public static func calculator(_ key: String, _ arguments: CVarArg...) -> String {
        text(key, table: "Calculator", language: language, arguments: arguments)
    }

    public static func settings(_ key: String, _ arguments: CVarArg...) -> String {
        text(key, table: "Settings", language: language, arguments: arguments)
    }
}
