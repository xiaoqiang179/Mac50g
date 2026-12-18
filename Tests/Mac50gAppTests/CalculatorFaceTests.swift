import AppKit
import Mac50gHost
import Testing
@testable import Mac50g

@Suite(.serialized) @MainActor
struct CalculatorFaceTests {
    private func controls(in view: NSView) -> [CalculatorKeyControl] {
        if let key = view as? CalculatorKeyControl { return [key] }
        return view.subviews.flatMap { controls(in: $0) }
    }

    private func makeController() -> CalculatorWindowController {
        _ = NSApplication.shared
        return CalculatorWindowController(
            session: EmulatorSession(persistenceEnabled: false, audioEnabled: false),
            restoreLayout: false
        )
    }

    @Test func annunciatorsRemainVisibleAboveLCDAndFollowIndividualBits() throws {
        let controller = makeController()
        let window = try #require(controller.window)
        defer { window.close() }
        let root = try #require(window.contentView)
        window.setContentSize(NSSize(width: 460, height: 820))
        root.layoutSubtreeIfNeeded()
        func descendants(_ view: NSView) -> [NSView] {
            view.subviews.flatMap { [$0] + descendants($0) }
        }
        let face = try #require(descendants(root).compactMap { $0 as? CalculatorFaceView }.first)
        let row = face.indicators
        let lcd = try #require(face.subviews.compactMap { $0 as? LCDView }.first)
        #expect(row.frame.minY >= 3)
        #expect(row.frame.maxY <= lcd.frame.minY)
        #expect(face.bounds.contains(row.frame))
        let icons = descendants(row).compactMap { $0 as? NSImageView }
        let labels = ["左换挡", "右换挡", "字母", "提醒", "忙碌", "传输"]
        #expect(icons.map { $0.accessibilityLabel() ?? "" } == labels)
        let dimImages = icons.map(\.image)
        func check(_ mask: UInt8) {
            row.update(mask)
            root.layoutSubtreeIfNeeded()
            var rightEdge = row.bounds.minX
            for (index, icon) in icons.enumerated() {
                let frame = icon.convert(icon.bounds, to: row)
                #expect(!frame.isEmpty && row.bounds.contains(frame))
                #expect(frame.minX >= rightEdge)
                rightEdge = frame.maxX
                #expect(icon.image != nil)
                #expect(!icon.isHiddenOrHasHiddenAncestor && icon.alphaValue > 0)
                let on = mask & (1 << index) != 0
                #expect((icon.image !== dimImages[index]) == on)
                #expect(icon.accessibilityValue() as? String == (on ? "亮起" : "熄灭"))
            }
        }
        check(0)
        for index in labels.indices {
            check(1 << index)
            check(0)
        }
        check(0x3F)
        check(0)
    }

    @Test func physicalKeyGroupsHaveDistinctFaceBrightness() throws {
        _ = NSApplication.shared
        let panel = HP50gKeyboardPanel(frame: NSRect(x: 0, y: 0, width: 548, height: 598))
        panel.layoutSubtreeIfNeeded()
        for control in controls(in: panel) {
            let cap = control.cap
            let bounds = control.bounds
            let bitmap = try #require(control.bitmapImageRepForCachingDisplay(in: bounds))
            control.cacheDisplay(in: bounds, to: bitmap)
            // 在主标左侧取样，避开文字、双色条和倒角。圆盘取各扇区靠近圆心处。
            var sample = NSPoint(x: 12, y: 18)
            if let tip = cap.direction?.iconCenter(in: bounds) {
                sample = NSPoint(x: (bounds.midX + tip.x) / 2, y: (bounds.midY + tip.y) / 2)
            }
            let x = Int(sample.x * CGFloat(bitmap.pixelsWide) / bounds.width)
            let y = Int((bounds.height - sample.y) * CGFloat(bitmap.pixelsHigh) / bounds.height)
            let ink = try #require(bitmap.colorAt(x: x, y: y)?.usingColorSpace(.sRGB))
            let level = Int(ink.greenComponent * 255)
            let key = control.calculatorKey
            switch key {
            case .soft1, .soft2, .soft3, .soft4, .soft5, .soft6, .left, .right, .up, .down:
                #expect(level > 135, "\(key) = \(level)")
            case .apps, .mode, .toolbox, .variables, .store, .next,
                 .history, .evaluate, .quote, .symbolic, .backspace,
                 .power, .squareRoot, .sine, .cosine, .tangent,
                 .exponent, .negate, .variable, .reciprocal:
                #expect((70...125).contains(level), "\(key) = \(level)")
            case .alpha, .leftShift, .rightShift, .enter: break
            default:
                #expect(level < 60, "\(key) = \(level)")
            }
        }
    }

    @Test func vectorLegendsFitEveryKeyThroughoutPress() throws {
        _ = NSApplication.shared
        let panel = HP50gKeyboardPanel(frame: .zero)
        let keys = controls(in: panel)
        let fixedStrip: Set<HP50gKey> = [.zero, .one, .two, .three, .four, .five, .six, .seven,
                                         .eight, .nine, .decimal, .space, .enter]
        for size in [NSSize(width: 438, height: 460), NSSize(width: 548, height: 596),
                     NSSize(width: 760, height: 540)] {
            panel.setFrameSize(size)
            panel.layoutSubtreeIfNeeded()
            var names = Set<String>()
            for key in keys {
                let normal = key.cap.legends(in: key.bounds, travel: 0)
                let down = key.cap.legends(in: key.bounds, travel: CalculatorKeycap.travel)
                try #require(normal.map(\.name) == down.map(\.name))
                for (index, legend) in normal.enumerated() {
                    names.insert(legend.name)
                    #expect(legend.image != nil, "\(legend.name)")
                    for group in [normal, down] {
                        let frame = group[index].frame
                        #expect(!frame.isEmpty && key.bounds.contains(frame), "\(legend.name) @ \(size)")
                        for other in group.dropFirst(index + 1) {
                            #expect(!frame.intersects(other.frame), "\(legend.name) / \(other.name)")
                        }
                    }
                    let shift = legend.frame.midY - down[index].frame.midY
                    let isFixed = fixedStrip.contains(key.calculatorKey) && legend.name != key.cap.title
                    let expected = isFixed ? 0 : CalculatorKeycap.travel
                    #expect(abs(shift - expected) < 0.001, "\(legend.name)")
                }
            }
            #expect(names.count == 161)
            #expect(names == Set(CalculatorKeycap.Legend.images.keys))
        }
    }

    @Test func resizingKeepsEveryKeyVisibleAndReachable() throws {
        let controller = makeController()
        let window = try #require(controller.window)
        defer { window.close() }
        let root = try #require(window.contentView)
        let directions: Set<HP50gKey> = [.up, .down, .left, .right]

        // 统一使用窗口坐标，确保不同层级的 flipped 视图也能正确区分上下。
        func hit(_ point: NSPoint) -> HP50gKey? {
            let position = root.superview?.convert(point, from: nil) ?? point
            return (root.hitTest(position) as? CalculatorKeyControl)?.calculatorKey
        }

        for size in [NSSize(width: 460, height: 820), NSSize(width: 576, height: 1040),
                     NSSize(width: 800, height: 940)] {
            window.setContentSize(size)
            root.layoutSubtreeIfNeeded()
            #expect(root.bounds.size == size)
            let visible = root.convert(root.bounds, to: nil)
            let keys = controls(in: root)
            #expect(keys.count == 51)
            #expect(Set(keys.map(\.calculatorKey)) == Set(HP50gKey.allCases))
            let up = try #require(keys.first { $0.calculatorKey == .up })
            let pad = up.convert(up.bounds, to: nil)
            #expect(abs(pad.width - pad.height) <= 1)
            for key in keys {
                let frame = key.convert(key.bounds, to: nil)
                let name = key.calculatorKey
                #expect(!key.isHiddenOrHasHiddenAncestor, "\(name) @ \(size)")
                #expect(frame.width >= 24 && frame.height >= 24, "\(name) @ \(size)")
                #expect(visible.contains(frame), "\(name) @ \(size)")
                #expect(key.visibleRect.contains(key.bounds), "\(name) @ \(size)")
                if directions.contains(name) {
                    #expect(frame == pad, "\(name) @ \(size)")
                } else {
                    #expect(hit(NSPoint(x: frame.midX, y: frame.midY)) == name, "\(name) @ \(size)")
                }
            }

            func padHit(_ x: CGFloat, _ y: CGFloat) -> HP50gKey? {
                hit(NSPoint(x: pad.midX + x * pad.width, y: pad.midY + y * pad.height))
            }
            let center = try #require(padHit(0, 0))
            #expect(directions.contains(center))
            #expect(padHit(0, 0.32) == .up)
            #expect(padHit(0, -0.32) == .down)
            #expect(padHit(-0.32, 0) == .left)
            #expect(padHit(0.32, 0) == .right)
            for x: CGFloat in [-1, 1] {
                for y: CGFloat in [-1, 1] {
                    #expect(padHit(0.26 * x, 0.20 * y) == (x < 0 ? .left : .right))
                    #expect(padHit(0.20 * x, 0.26 * y) == (y < 0 ? .down : .up))
                    #expect(padHit(0.42 * x, 0.42 * y) == nil)
                }
            }
        }
    }

    @Test func draggingAcrossDirectionBoundaryReleasesOriginalKey() throws {
        let controller = makeController()
        let window = try #require(controller.window)
        defer { window.close() }
        let root = try #require(window.contentView)
        root.layoutSubtreeIfNeeded()
        let left = try #require(controls(in: root).first { $0.calculatorKey == .left })
        let frame = left.convert(left.bounds, to: nil)
        let start = NSPoint(x: frame.midX - frame.width * 0.31, y: frame.midY)
        let end = NSPoint(x: frame.midX, y: frame.midY + frame.height * 0.31)
        var transitions: [Bool] = []
        left.isInputAllowed = { true }
        left.onPressedChange = { _, pressed in transitions.append(pressed) }
        func event(_ type: NSEvent.EventType, _ location: NSPoint) throws -> NSEvent {
            try #require(NSEvent.mouseEvent(with: type, location: location, modifierFlags: [],
                                            timestamp: 0, windowNumber: window.windowNumber, context: nil,
                                            eventNumber: 1, clickCount: 1, pressure: 1))
        }
        left.mouseDown(with: try event(.leftMouseDown, start))
        left.mouseDragged(with: try event(.leftMouseDragged, end))
        #expect(transitions == [true, false])
        left.mouseDragged(with: try event(.leftMouseDragged, start))
        left.mouseUp(with: try event(.leftMouseUp, start))
        #expect(transitions == [true, false, true, false])
        #expect(left.accessibilityValue() as? String == "未按下")
    }

    @Test func externalHighlightsTrackPressReleaseAndCancellation() throws {
        let controller = makeController()
        let window = try #require(controller.window)
        defer { window.close() }
        let root = try #require(window.contentView)
        let keys = controls(in: root)
        let center = NotificationCenter.default
        func post(_ key: HP50gKey, pressed: Bool) {
            center.post(name: .mac50gControlKeyVisualState, object: nil,
                        userInfo: ["key": key, "pressed": pressed])
        }
        func expectPressed(_ pressed: Set<HP50gKey>) {
            for key in keys {
                let active = pressed.contains(key.calculatorKey)
                #expect(key.externalPressed == active)
                #expect(key.aiHighlighted == active)
                #expect(key.accessibilityValue() as? String == (active ? "已按下" : "未按下"))
            }
        }
        #expect(keys.count == 51)
        expectPressed([])
        post(.leftShift, pressed: true)
        post(.up, pressed: true)
        expectPressed([.leftShift, .up])
        post(.leftShift, pressed: false)
        expectPressed([.up])
        post(.enter, pressed: true)
        expectPressed([.up, .enter])
        center.post(name: .mac50gControlKeyVisualState, object: nil, userInfo: ["clearAll": true])
        expectPressed([])
    }

    @Test func nativePressSurvivesClearingAIHighlights() throws {
        _ = NSApplication.shared
        let root = CalculatorKeyboardView()
        let panel = HP50gKeyboardPanel()
        let coordinator = CalculatorKeyboardCoordinator(
            session: EmulatorSession(persistenceEnabled: false, audioEnabled: false),
            rootView: root, panel: panel)
        root.isInputAllowed = { true }
        let key = try #require(controls(in: panel).first { $0.calculatorKey == .seven })
        let down = try #require(NSEvent.keyEvent(
            with: .keyDown, location: .zero, modifierFlags: [], timestamp: 0, windowNumber: 0,
            context: nil, characters: "7", charactersIgnoringModifiers: "7", isARepeat: false, keyCode: 26))
        root.keyDown(with: down)
        #expect(key.externalPressed && !key.aiHighlighted)
        coordinator.setAIKeyVisual(.seven, pressed: true)
        #expect(key.aiHighlighted)
        coordinator.clearAIVisual()
        #expect(key.externalPressed && !key.aiHighlighted)
        coordinator.cancelInput()
        #expect(!key.externalPressed)
    }
}
