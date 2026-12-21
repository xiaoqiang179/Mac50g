import AppKit
import Mac50gHost
import Mac50gL10n
import Testing
@testable import Mac50g

@Suite(.serialized) @MainActor
struct HP48GXKeyboardPanelTests {
    private func makePanel() -> (NSWindow, HP48GXKeyboardPanel) {
        _ = NSApplication.shared
        let rect = NSRect(x: 0, y: 0, width: 548, height: 598)
        let window = NSWindow(contentRect: rect, styleMask: [.titled], backing: .buffered, defer: false)
        window.isReleasedWhenClosed = false
        let panel = HP48GXKeyboardPanel(frame: rect)
        window.contentView?.addSubview(panel)
        panel.layoutSubtreeIfNeeded()
        return (window, panel)
    }

    private func keyboard(_ type: NSEvent.EventType, _ code: UInt16, _ text: String = "",
                          flags: NSEvent.ModifierFlags = [], repeatKey: Bool = false) throws -> NSEvent {
        try #require(NSEvent.keyEvent(with: type, location: .zero, modifierFlags: flags,
                                      timestamp: 0, windowNumber: 0, context: nil, characters: text,
                                      charactersIgnoringModifiers: text, isARepeat: repeatKey, keyCode: code))
    }

    private func mouse(_ type: NSEvent.EventType, over control: NSView) throws -> NSEvent {
        let rect = control.convert(control.bounds, to: nil)
        return try #require(NSEvent.mouseEvent(with: type, location: NSPoint(x: rect.midX, y: rect.midY),
                                               modifierFlags: [], timestamp: 0,
                                               windowNumber: control.window?.windowNumber ?? 0, context: nil,
                                               eventNumber: 1, clickCount: 1, pressure: 1))
    }

    @Test func keyboardFollowsGXLayoutAtDifferentSizesAndRoutesAll49Buttons() throws {
        let (window, panel) = makePanel()
        defer { window.close() }
        let keys = HP48GXKey.layout.flatMap { $0 }
        let buttons = panel.subviews
        #expect(buttons.count == 49)
        #expect(buttons.compactMap { $0.identifier?.rawValue } == keys.map(\.rawValue))
        for size in [NSSize(width: 548, height: 598), NSSize(width: 319, height: 370)] {
            panel.setFrameSize(size)
            panel.layoutSubtreeIfNeeded()
            for (i, button) in buttons.enumerated() {
                #expect(panel.bounds.contains(button.frame))
                #expect(buttons.prefix(i).allSatisfy { !$0.frame.intersects(button.frame) })
                #expect(button.accessibilityRole() == .button)
                #expect(button.accessibilityLabel()?.isEmpty == false)
            }
            let enter = try #require(buttons.first { $0.identifier?.rawValue == "enter" })
            #expect(enter.frame.minX == buttons[0].frame.minX)
            #expect(enter.frame.maxX == buttons[1].frame.maxX)
        }
        var down: [HP48GXKey] = [], up: [HP48GXKey] = []
        panel.onKeyChange = { key, pressed in
            if pressed { down.append(key) } else { up.append(key) }
        }
        for button in buttons {
            button.mouseDown(with: try mouse(.leftMouseDown, over: button))
            #expect(window.firstResponder === panel)
            #expect(button.accessibilityValue() as? String == L10n.calculator("key.pressed"))
            button.mouseUp(with: try mouse(.leftMouseUp, over: button))
            #expect(button.accessibilityValue() as? String == L10n.calculator("key.released"))
        }
        #expect(down == keys)
        #expect(up == keys)
    }

    @Test func keyFacesDistinguishBothShiftsAndPressedState() throws {
        let (window, panel) = makePanel()
        defer { window.close() }
        func sample(_ key: HP48GXKey) throws -> NSColor {
            let button = try #require(panel.subviews.first { $0.identifier?.rawValue == key.rawValue })
            let bitmap = try #require(button.bitmapImageRepForCachingDisplay(in: button.bounds))
            button.cacheDisplay(in: button.bounds, to: bitmap)
            return try #require(bitmap.colorAt(x: bitmap.pixelsWide / 5, y: bitmap.pixelsHigh * 2 / 3)?
                .usingColorSpace(.sRGB))
        }
        let purple = try sample(.leftShift)
        let cyan = try sample(.rightShift)
        #expect(purple.blueComponent > purple.redComponent && purple.redComponent > purple.greenComponent)
        #expect(cyan.blueComponent > cyan.greenComponent && cyan.greenComponent > cyan.redComponent)
        let normal = try sample(.soft1)
        panel.keyDown(with: try keyboard(.keyDown, 122))
        let pressed = try sample(.soft1)
        #expect(pressed.greenComponent < normal.greenComponent)
        panel.cancelInput()
        let restored = try sample(.soft1)
        #expect(restored == normal)
    }

    @Test func physicalKeyboardUsesGXLettersArrowsNumbersAndOperators() throws {
        let (window, panel) = makePanel()
        defer { window.close() }
        #expect(window.makeFirstResponder(panel))
        var down: [HP48GXKey] = [], up: [HP48GXKey] = []
        panel.onKeyChange = { key, pressed in
            if pressed { down.append(key) } else { up.append(key) }
        }
        let alphabet: [UInt16] = [0, 11, 8, 2, 14, 3, 5, 4, 34, 38, 40, 37, 46,
                                  45, 31, 35, 12, 15, 1, 17, 32, 9, 13, 7, 16, 6]
        for (code, letter) in zip(alphabet, "abcdefghijklmnopqrstuvwxyz") {
            panel.keyDown(with: try keyboard(.keyDown, code, String(letter)))
            panel.keyUp(with: try keyboard(.keyUp, code))
        }
        let letters: [HP48GXKey] = [
            .soft1, .soft2, .soft3, .soft4, .soft5, .soft6, .math, .program, .custom, .variables, .up,
            .next, .quote, .store, .evaluate, .left, .down, .right, .sine, .cosine, .tangent,
            .squareRoot, .power, .reciprocal, .negate, .exponent
        ]
        #expect(down == letters)
        #expect(up == letters)
        let special: [(UInt16, HP48GXKey)] = [
            (122, .soft1), (120, .soft2), (99, .soft3), (118, .soft4), (96, .soft5), (97, .soft6),
            (123, .left), (124, .right), (125, .down), (126, .up), (53, .on),
            (36, .enter), (76, .enter), (51, .backspace), (117, .delete), (49, .space),
            (48, .alpha), (33, .leftShift), (30, .rightShift), (39, .quote),
            (24, .add), (69, .add), (27, .subtract), (78, .subtract), (67, .multiply),
            (44, .divide), (75, .divide), (47, .decimal), (65, .decimal)
        ]
        let digits: [HP48GXKey] = [.zero, .one, .two, .three, .four, .five, .six, .seven, .eight, .nine]
        let top: [UInt16] = [29, 18, 19, 20, 21, 23, 22, 26, 28, 25]
        let pad: [UInt16] = [82, 83, 84, 85, 86, 87, 88, 89, 91, 92]
        for (code, key) in special + zip(top, digits) + zip(pad, digits) {
            let event = try keyboard(.keyDown, code)
            #expect(HP48GXKeyboardPanel.key(for: event) == key)
            let command = try keyboard(.keyDown, code, flags: [.command])
            #expect(HP48GXKeyboardPanel.key(for: command) == nil)
        }
        let multiply = try keyboard(.keyDown, 28, "*", flags: [.shift])
        #expect(HP48GXKeyboardPanel.key(for: multiply) == .multiply)
        let plus = try keyboard(.keyDown, 30, "+")
        #expect(HP48GXKeyboardPanel.key(for: plus) == .add)
    }

    @Test func mixedSourcesReleaseOnlyOnceAndDraggingOutEndsMouseInput() throws {
        let (window, panel) = makePanel()
        defer { window.close() }
        let soft1 = try #require(panel.subviews.first)
        var changes: [Bool] = []
        panel.onKeyChange = { key, pressed in
            #expect(key == .soft1)
            changes.append(pressed)
        }
        soft1.mouseDown(with: try mouse(.leftMouseDown, over: soft1))
        panel.keyDown(with: try keyboard(.keyDown, 122))
        panel.keyDown(with: try keyboard(.keyDown, 122, repeatKey: true))
        panel.keyDown(with: try keyboard(.keyDown, 0, "a"))
        soft1.mouseDragged(with: try mouse(.leftMouseDragged, over: panel.subviews[1]))
        panel.keyUp(with: try keyboard(.keyUp, 122))
        #expect(changes == [true])
        panel.keyUp(with: try keyboard(.keyUp, 0, flags: [.command]))
        soft1.mouseUp(with: try mouse(.leftMouseUp, over: soft1))
        #expect(changes == [true, false])
        soft1.mouseDown(with: try mouse(.leftMouseDown, over: soft1))
        soft1.mouseDragged(with: try mouse(.leftMouseDragged, over: panel.subviews[1]))
        #expect(changes == [true, false, true, false])
    }

    @Test func focusChangesAndWindowResignationCancelInputWithoutStaleReleases() throws {
        let (window, panel) = makePanel()
        defer { window.close() }
        let button = try #require(panel.subviews.first)
        var changes: [Bool] = []
        panel.onKeyChange = { _, pressed in changes.append(pressed) }
        #expect(button.accessibilityPerformPress())
        #expect(window.makeFirstResponder(nil))
        #expect(changes == [true, false])
        button.mouseDown(with: try mouse(.leftMouseDown, over: button))
        #expect(window.firstResponder === panel)
        panel.keyDown(with: try keyboard(.keyDown, 53))
        NotificationCenter.default.post(name: NSWindow.didResignKeyNotification, object: window)
        panel.cancelInput()
        button.mouseUp(with: try mouse(.leftMouseUp, over: button))
        #expect(changes == [true, false, true, true, false, false])
    }
}
