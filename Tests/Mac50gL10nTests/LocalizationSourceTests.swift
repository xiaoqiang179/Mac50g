import Foundation
import Testing

/// 直接检查源文件。SwiftPM 编译后的字典已经丢失了同名键的重复定义。
struct LocalizationSourceTests {
    private let root = URL(fileURLWithPath: #filePath)
        .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()

    @Test func checksKeysAndAppKitLiterals() throws {
        let resources = root.appendingPathComponent("Sources/Mac50gL10n/Resources")
        var tables: [String: Set<String>] = [:]
        for language in ["en", "zh-Hans"] {
            let folder = resources.appendingPathComponent(language + ".lproj")
            let files = try FileManager.default.contentsOfDirectory(at: folder, includingPropertiesForKeys: nil)
            for file in files where file.pathExtension == "strings" {
                let source = try String(contentsOf: file, encoding: .utf8)
                let keys = source.matches(of: /"([A-Za-z0-9_.-]+)"\s*=/).map { String($0.1) }
                #expect(keys.count == Set(keys).count, "Duplicate key in \(file.path)")
                let table = file.deletingPathExtension().lastPathComponent
                if language == "en" { tables[table] = Set(keys) }
            }
        }
        // 硬件型号、皮肤标题和数值占位符没有可翻译文案。
        let exceptions: Set<String> = ["Mac50g — HP 50g", "Mac50g — \\(title)", "HP 82240B", "HP 50g", "20×", "0%"]
        let literal = /(?:withTitle:|\.(?:title|toolTip|messageText|informativeText|placeholderString|prompt) =|setAccessibilityLabel\(|labelWithString:|NS(?:Menu|Button)\(title:)\s*"([^"]+)"/
        let lookup = /L10n\.(app|calculator|printer|settings)\(\s*"([A-Za-z0-9_.-]+)"/
        for module in ["Sources/Mac50g", "tools/ai-assistant/native"] {
            let files = try #require(FileManager.default.enumerator(at: root.appendingPathComponent(module),
                                                                   includingPropertiesForKeys: nil))
            for case let url as URL in files where url.pathExtension == "swift" {
                let source = try String(contentsOf: url, encoding: .utf8)
                for match in source.matches(of: lookup) {
                    let table = match.1 == "app" ? "Localizable" : match.1.capitalized
                    #expect(tables[table]?.contains(String(match.2)) == true, "\(url.lastPathComponent): \(match.0)")
                }
                for match in source.matches(of: literal) {
                    #expect(exceptions.contains(String(match.1)), "\(url.lastPathComponent): \(match.0)")
                }
            }
        }
    }
}
