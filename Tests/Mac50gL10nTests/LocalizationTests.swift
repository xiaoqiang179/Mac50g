import Foundation
import Testing
@testable import Mac50gL10n

struct LocalizationTests {
    @Test func languageOrderAndFallback() {
        #expect(LanguagePreference.system.resolve(preferred: ["zh-Hans-CN", "en"]) == "zh-Hans")
        #expect(LanguagePreference.system.resolve(preferred: ["en-GB", "zh-Hans"]) == "en")
        #expect(LanguagePreference.system.resolve(preferred: ["fr", "zh-Hans"]) == "zh-Hans")
        #expect(LanguagePreference.system.resolve(preferred: ["de"]) == "en")
        #expect(LanguagePreference.english.resolve(preferred: ["zh-Hans"]) == "en")
        #expect(LanguagePreference.simplifiedChinese.resolve(preferred: ["en"]) == "zh-Hans")
        #expect(L10n.text("menu.file", table: "Localizable", language: "unknown", arguments: []) == "File")
    }

    @MainActor @Test func switchesImmediatelyAndPersists() {
        let previous = L10n.preference
        defer { L10n.preference = previous }
        L10n.preference = .english
        #expect(L10n.app("menu.file") == "File")
        let observer = NotificationCenter.default.addObserver(forName: L10n.didChange, object: nil, queue: nil) { _ in
            #expect(L10n.app("menu.file") == "文件")
        }
        L10n.preference = .simplifiedChinese
        NotificationCenter.default.removeObserver(observer)
        #expect(L10n.app("menu.view") == "显示")
        #expect(UserDefaults.standard.string(forKey: "Mac50gInterfaceLanguage") == "zh-Hans")
        L10n.preference = .system
        #expect(UserDefaults.standard.string(forKey: "Mac50gInterfaceLanguage") == nil)
    }

    @Test func matchingTranslations() throws {
        func read(_ code: String) throws -> [String: [String: String]] {
            let folder = try #require(L10n.resources.url(forResource: code, withExtension: "lproj"))
            var tables: [String: [String: String]] = [:]
            for url in try FileManager.default.contentsOfDirectory(at: folder, includingPropertiesForKeys: nil)
            where url.pathExtension == "strings" {
                let data = try Data(contentsOf: url)
                let values = try PropertyListSerialization.propertyList(from: data, format: nil)
                tables[url.lastPathComponent] = try #require(values as? [String: String])
            }
            return tables
        }
        let en = try read("en")
        let zh = try read("zh-Hans")
        #expect(!en.isEmpty)
        #expect(en.keys == zh.keys)
        for (table, pairs) in en {
            let translated = try #require(zh[table])
            #expect(pairs.keys == translated.keys)
            for (key, value) in pairs {
                let other = try #require(translated[key])
                #expect(!value.isEmpty && !other.isEmpty)
                #expect(placeholders(value) == placeholders(other), "\(table).\(key)")
            }
        }
    }

    private func placeholders(_ value: String) -> [String] {
        value.replacingOccurrences(of: "%%", with: "")
            .matches(of: /%(?:(\d+)\$)?[-+ 0#]*[0-9.]*([hlz]*[a-zA-Z@])/)
            .enumerated().map { index, match in
                "\(match.1.map(String.init) ?? String(index + 1)):\(match.2)"
            }.sorted()
    }
}
