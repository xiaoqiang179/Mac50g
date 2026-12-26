import AppKit
import Mac50gHost
import Testing
@testable import Mac50g

struct SandboxKeyLegendsTests {
    @Test func catalogEncodesCanonicalKeyNamesAndExplicitBlankLegends() throws {
        let legends = SandboxKeyLegends.all
        #expect(legends.count == 51)
        #expect(legends.map(\.key) == HP50gKey.allCases)
        let data = try JSONEncoder().encode(legends)
        let json = try JSONSerialization.jsonObject(with: data)
        let rows = try #require(json as? [[String: Any]])
        #expect(rows.compactMap { $0["key"] as? String } == HP50gKey.allCases.map(\.rawValue))
        for (entry, row) in zip(legends, rows) {
            #expect(row["normal"] as? String == entry.normal)
            #expect(row["leftShift"] as? String == entry.leftShift)
            #expect(row["rightShift"] as? String == entry.rightShift)
            #expect(row["alpha"] as? String == entry.alpha)
            #expect(row["liveLCDSlot"] as? Int == entry.liveLCDSlot)
        }
        #expect(legends.filter { !$0.alpha.isEmpty }.map(\.alpha).joined() == "ABCDEFGHIJKLMNOPQRSTUVWXYZ")
        let up = try #require(legends.first { $0.key == .up })
        #expect([up.normal, up.leftShift, up.rightShift, up.alpha] == ["▲", "", "", ""])
        let root = try #require(legends.first { $0.key == .squareRoot })
        #expect([root.normal, root.leftShift, root.rightShift, root.alpha] == ["√X", "X²", "ˣ√Y", "R"])
    }

    @Test func onlyTheSixFunctionKeysReferToLiveMenuSlots() {
        let soft = SandboxKeyLegends.all.filter { $0.liveLCDSlot != nil }
        #expect(soft.map(\.key) == [.soft1, .soft2, .soft3, .soft4, .soft5, .soft6])
        #expect(soft.compactMap(\.liveLCDSlot) == Array(1...6))
        #expect(soft.map(\.normal) == ["F1", "F2", "F3", "F4", "F5", "F6"])
        #expect(soft.map(\.leftShift) == ["Y=", "WIN", "GRAPH", "2D/3D", "TBLSET", "TABLE"])
        #expect(soft.allSatisfy { $0.rightShift.isEmpty })
    }

    @Test @MainActor func catalogMatchesEveryKeycapOnTheNativePanel() throws {
        _ = NSApplication.shared
        let panel = HP50gKeyboardPanel(frame: .zero)
        let buttons = panel.subviews.compactMap { $0 as? CalculatorKeyControl }
        #expect(buttons.count == SandboxKeyLegends.all.count)
        for entry in SandboxKeyLegends.all {
            let button = try #require(buttons.first { $0.calculatorKey == entry.key })
            let cap = button.cap
            #expect([entry.normal, entry.leftShift, entry.rightShift, entry.alpha] ==
                    [cap.title, cap.left ?? "", cap.right ?? "", cap.alpha ?? ""])
        }
    }
}
