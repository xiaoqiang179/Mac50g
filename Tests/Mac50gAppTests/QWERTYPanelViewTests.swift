import AppKit
import Mac50gL10n
import Testing
@testable import Mac50g

@MainActor @Suite(.serialized)
struct QWERTYPanelViewTests {
    init() { _ = NSApplication.shared }

    @Test func ordinaryKeysReturnToTheirOriginalAppearanceAfterEachClick() throws {
        let panel = QWERTYPanelView(frame: NSRect(x: 0, y: 0, width: 560, height: 900))
        panel.layoutSubtreeIfNeeded()
        var typed: [String] = []
        panel.onInput = { typed.append($0) }
        let inputs = QWERTYLayout.rows.joined().filter { $0 != "⇧" }
        for input in inputs {
            let key = try #require(panel.button(for: input))
            let before = try appearance(of: key)
            key.highlight(true)
            let depressed = try appearance(of: key) != before
            #expect(depressed, "\(input) lost press feedback")
            key.highlight(false)
            key.performClick(nil)
            #expect(!key.isHighlighted, "\(input)")
            #expect(key.state == .off, "\(input)")
            let restored = try appearance(of: key) == before
            #expect(restored, "\(input) remained pressed after release")
        }
        #expect(typed == inputs)
    }

    private func appearance(of key: QWERTYButton) throws -> Data {
        let bitmap = try #require(key.bitmapImageRepForCachingDisplay(in: key.bounds))
        key.cacheDisplay(in: key.bounds, to: bitmap)
        return try #require(bitmap.representation(using: .png, properties: [:]))
    }

    @Test func sharedKeyLegendsHaveTheSameImageAndSizeAfterIndependentResizes() throws {
        let native = HP50gKeyboardPanel(frame: .zero)
        let panel = QWERTYPanelView(frame: NSRect(x: 0, y: 0, width: 560, height: 900))
        panel.matchLegends(to: native)
        panel.layoutSubtreeIfNeeded()
        let physical = native.subviews.compactMap { $0 as? CalculatorKeyControl }
        for size in [NSSize(width: 516, height: 487), NSSize(width: 438, height: 460)] {
            native.setFrameSize(size)
            native.layoutSubtreeIfNeeded()
            panel.localize()
            for name in ["SPC", "ENTER", "⌫"] {
                let original = try #require(physical.first { $0.cap.title == name })
                let key = try #require(panel.button(for: name))
                let a = try #require(original.cap.legends(in: original.bounds, travel: 0).last)
                let b = try #require(key.cap.legends(in: key.bounds, travel: 0).last)
                #expect(a.image === b.image)
                #expect(a.frame.size == b.frame.size)
            }
        }
    }

    @Test func panelKeepsSixRowsAndReferenceWithinBounds() throws {
        let panel = QWERTYPanelView(frame: .zero)
        let table = try #require(panel.subviews.compactMap { $0 as? RPLReferenceView }.first)
        let fields = table.subviews.compactMap { $0 as? NSTextField }
        let buttons = panel.subviews.compactMap { $0 as? NSButton }
        #expect(fields.count == 27)
        #expect(buttons.count == 46)
        #expect(Set(buttons.compactMap { $0.identifier }).count == buttons.count)

        for (width, height) in [(360, 450), (360, 820), (520, 905), (560, 1020)] {
            panel.setFrameSize(NSSize(width: width, height: height))
            panel.layoutSubtreeIfNeeded()
            #expect(panel.bounds.contains(table.frame))
            for field in fields {
                #expect(table.bounds.contains(field.frame))
                #expect(field.intrinsicContentSize.width <= field.frame.width, "\(field.stringValue)")
            }
            for (index, button) in buttons.enumerated() {
                #expect(panel.bounds.contains(button.frame))
                #expect(button.frame.minY > table.frame.maxY)
                #expect(button.frame.width >= 30 && button.frame.height >= 30)
                #expect(!buttons.dropFirst(index + 1).contains { button.frame.intersects($0.frame) })
            }
            let groups = Dictionary(grouping: buttons, by: { $0.frame.minY })
            let rows = groups.keys.sorted().map { y in
                groups[y, default: []].sorted { $0.frame.minX < $1.frame.minX }.compactMap { $0.identifier?.rawValue }
            }
            #expect(rows == QWERTYLayout.rows)
            #expect(rows.dropFirst(2).prefix(3).flatMap { $0 }.joined() == "QWERTYUIOPASDFGHJKL⇧ZXCVBNM⌫")
        }
    }

    @Test func shiftOnlyAffectsTheNextLetterAndResetsOnLock() throws {
        let panel = QWERTYPanelView(frame: .zero)
        var inputs: [String] = []
        panel.onInput = { inputs.append($0) }
        let shift = try #require(panel.button(for: "⇧"))
        let letter = try #require(panel.button(for: "Q"))
        let symbol = try #require(panel.button(for: "→"))
        let cursor = try #require(panel.button(for: "RIGHT"))
        shift.performClick(nil)
        #expect(letter.title == "q")
        #expect(shift.state == .on)
        symbol.performClick(nil)
        letter.performClick(nil)
        #expect(shift.state == .off)
        #expect(letter.title == "Q")
        letter.performClick(nil)
        cursor.performClick(nil)
        #expect(inputs == ["→", "q", "Q", "RIGHT"])
        shift.performClick(nil)
        panel.isInputEnabled = false
        #expect(letter.title == "Q")
        #expect(!shift.isEnabled && !letter.isEnabled)
        letter.performClick(nil)
        #expect(inputs.count == 4)
        panel.isInputEnabled = true
        #expect(shift.isEnabled && letter.isEnabled)
    }

    @Test func liveLanguageChangesPreserveObjectExamplesAndShift() throws {
        let saved = L10n.preference
        defer { L10n.preference = saved }
        L10n.preference = .english
        let panel = QWERTYPanelView(frame: NSRect(x: 0, y: 0, width: 360, height: 450))
        let table = try #require(panel.subviews.compactMap { $0 as? RPLReferenceView }.first)
        let fields = table.subviews.compactMap { $0 as? NSTextField }
        let shift = try #require(panel.button(for: "⇧"))
        shift.performClick(nil)
        for language in [LanguagePreference.simplifiedChinese, .english] {
            L10n.preference = language
            panel.layoutSubtreeIfNeeded()
            #expect(fields.first?.stringValue == L10n.calculator("qwerty.type"))
            #expect(fields.last?.stringValue == "« DUP * »")
            #expect(shift.accessibilityLabel() == L10n.calculator("qwerty.uppercase"))
            #expect(panel.button(for: "A")?.title == "a")
        }
    }
}
