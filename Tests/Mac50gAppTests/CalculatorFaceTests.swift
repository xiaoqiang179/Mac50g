import AppKit
import Mac50gL10n
import Mac50gHost
import Testing
@testable import Mac50g

@Suite(.serialized) @MainActor
struct CalculatorFaceTests {
    private var chinese: Bool { L10n.language == "zh-Hans" }

    private func pressedValue(_ active: Bool) -> String {
        chinese ? (active ? "已按下" : "未按下") : (active ? "Pressed" : "Not pressed")
    }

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

    @Test func nativeWindowButtonsShareTheTopOfTheFaceWithIndicators() throws {
        let controller = makeController()
        let window = try #require(controller.window)
        defer { window.close() }
        #expect(window.styleMask.contains([.titled, .closable, .miniaturizable, .resizable, .fullSizeContentView]))
        #expect(window.titleVisibility == .hidden && !window.title.isEmpty)
        #expect(window.titlebarAppearsTransparent)
        #expect(window.titlebarSeparatorStyle == .none)
        #expect(window.toolbar == nil)
        #expect(window.isMovable)
        let split = try #require(window.contentView as? NSSplitView)
        let face = try #require(split.arrangedSubviews.first?.subviews.compactMap { $0 as? CalculatorFaceView }.first)
        let lcd = try #require(face.subviews.compactMap { $0 as? LCDView }.first)
        #expect(!face.subviews.contains { ($0 as? NSTextField)?.stringValue == "HP 50g" })
        for size in [window.contentMinSize, NSSize(width: 576, height: 1040)] {
            window.setContentSize(size)
            split.superview?.layoutSubtreeIfNeeded()
            #expect(face.convert(face.bounds, to: nil).maxY == window.frame.height)
            #expect(window.contentLayoutRect.contains(lcd.convert(lcd.bounds, to: nil)))
            let controls = controller.workspace.controls
            let group = controls.convert(controls.bounds, to: face)
            #expect(face.bounds.contains(group))
            #expect(!group.intersects(face.indicators.frame) && group.maxY <= lcd.frame.minY)
            let root = try #require(split.superview)
            for button in [controls.printer, controls.keyboard, controls.assistant] {
                let frame = button.convert(button.bounds, to: root)
                let point = NSPoint(x: frame.midX, y: frame.midY)
                #expect(!button.isHiddenOrHasHiddenAncestor && button.image != nil)
                #expect(frame.width >= 24 && frame.height >= 20)
                #expect(root.hitTest(point) === button)
            }
            let dragPoint = NSPoint(x: face.bounds.midX, y: face.indicators.frame.midY)
            let hit = face.hitTest(face.convert(dragPoint, to: face.superview))
            #expect(hit === face && face.mouseDownCanMoveWindow)
            for type in [NSWindow.ButtonType.closeButton, .miniaturizeButton, .zoomButton] {
                let button = try #require(window.standardWindowButton(type))
                let frame = button.convert(button.bounds, to: face)
                #expect(button.isEnabled && !button.isHiddenOrHasHiddenAncestor && !frame.isEmpty)
                #expect(face.bounds.contains(frame))
                #expect(!frame.intersects(group))
                #expect(frame.maxY <= lcd.frame.minY)
                #expect(!frame.intersects(face.indicators.frame))
                #expect((face.indicators.frame.minY...face.indicators.frame.maxY).contains(frame.midY))
            }
        }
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
        let labels = chinese
            ? ["左换挡", "右换挡", "字母", "提醒", "忙碌", "传输"]
            : ["Left Shift", "Right Shift", "Alpha", "Alert", "Busy", "Transmit"]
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
                let expected = chinese ? (on ? "亮起" : "熄灭") : (on ? "On" : "Off")
                #expect(icon.accessibilityValue() as? String == expected)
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

    @Test func languageChangePreservesKeyAndLampState() throws {
        let previous = L10n.preference
        defer { L10n.preference = previous }
        L10n.preference = .english
        let controller = makeController()
        let window = try #require(controller.window)
        let inspector = RegisterInspectorWindowController()
        defer {
            inspector.close()
            window.close()
        }
        func descendants(_ view: NSView) -> [NSView] {
            view.subviews.flatMap { [$0] + descendants($0) }
        }
        let root = try #require(window.contentView)
        let face = try #require(descendants(root).compactMap { $0 as? CalculatorFaceView }.first)
        let status = try #require(face.subviews.compactMap { $0 as? NSTextField }.first {
            $0.stringValue == "Press ⌘N to create a calculator or ⌘O to open a document"
        })
        let registerRoot = try #require(inspector.window?.contentView)
        let table = try #require(descendants(registerRoot).compactMap { $0 as? NSTableView }.first)
        let sdCard = SDCardManager()
        let invalidFolder = URL(fileURLWithPath: "/dev/null")
        #expect(!sdCard.mountDirectory(at: invalidFolder))
        #expect(sdCard.errorMessage == "SD card must be a local directory.")
        #expect(table.tableColumns.map(\.title) == ["Register", "Hex value"])
        let keys = controls(in: root)
        let enter = try #require(keys.first { $0.calculatorKey == .enter })
        let lamp = try #require(face.indicators.subviews.first as? NSImageView)
        face.indicators.update(1)
        let image = lamp.image
        enter.externalPressed = true
        #expect(enter.accessibilityLabel() == "Enter")
        #expect(enter.accessibilityValue() as? String == "Pressed")
        #expect(lamp.accessibilityLabel() == "Left Shift")
        #expect(inspector.window?.title == "Saturn Registers")
        let error = Emu48KMLParserError.unknownToken("Foo", "a.kml", 42)
        #expect(CalculatorErrorMessage.describe(error) == "Unknown KML token Foo at a.kml:42")
        L10n.preference = .simplifiedChinese
        #expect(status.stringValue == "按 ⌘N 新建计算器，或按 ⌘O 打开存档")
        #expect(controls(in: root) == keys)
        #expect(enter.externalPressed)
        #expect(enter.accessibilityLabel() == "回车")
        #expect(enter.accessibilityValue() as? String == "已按下")
        #expect(enter.toolTip == "回车")
        #expect(lamp.accessibilityLabel() == "左换挡")
        #expect(lamp.accessibilityValue() as? String == "亮起")
        #expect(lamp.image === image)
        #expect(inspector.window?.title == "Saturn 寄存器")
        #expect(table.tableColumns.map(\.title) == ["寄存器", "十六进制值"])
        #expect(!sdCard.mountDirectory(at: invalidFolder))
        #expect(sdCard.errorMessage == "请选择本地文件夹作为 SD 卡。")
        #expect(CalculatorErrorMessage.describe(error) == "未知的 KML 标记 Foo，位置 a.kml:42")
        L10n.preference = .english
        #expect(enter.externalPressed && enter.toolTip == "Enter")
        #expect(lamp.accessibilityValue() as? String == "On")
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
            // Sample left of the legend, clear of text, stripes, and bevels. Sample each disc sector near the center.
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
            let extensionKeys = QWERTYLayout.rows.joined().map { $0 } + "abcdefghijklmnopqrstuvwxyz".map(String.init)
            for input in extensionKeys {
                let cap = CalculatorKeycap(qwerty: input)
                for bounds in [NSRect(x: 0, y: 0, width: 32, height: 31),
                               NSRect(x: 0, y: 0, width: 50, height: 55)] {
                    for travel in [0, CalculatorKeycap.travel] {
                        let legend = try #require(cap.legends(in: bounds, travel: travel).first)
                        #expect(legend.image != nil && !legend.frame.isEmpty && bounds.contains(legend.frame), "\(input)")
                        names.insert(legend.name)
                    }
                }
            }
            #expect(names == Set(CalculatorKeycap.Legend.images.keys))
        }
    }

    @Test func resizingKeepsEveryKeyVisibleAndReachable() throws {
        let controller = makeController()
        let window = try #require(controller.window)
        defer { window.close() }
        let root = try #require(window.contentView)
        let directions: Set<HP50gKey> = [.up, .down, .left, .right]

        // Window coordinates preserve vertical ordering across nested flipped views.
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
        #expect(left.accessibilityValue() as? String == pressedValue(false))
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
                #expect(key.accessibilityValue() as? String == pressedValue(active))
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
