import AppKit
import Mac50gHost
import Testing
@testable import Mac50g

@Suite(.serialized) @MainActor
struct ShortcutRecorderTests {
    @Test func specialKeysAreCandidatesAndOnlyExplicitSaveApplies() throws {
        _ = NSApplication.shared
        let window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 650, height: 180),
                              styleMask: [.titled], backing: .buffered, defer: false)
        window.isReleasedWhenClosed = false
        let recorder = ShortcutRecorderView(frame: NSRect(x: 0, y: 0, width: 650, height: 180))
        window.contentView = recorder
        defer { recorder.cancelRecording(); window.close() }
        var saved: [HostKeyStroke] = []
        recorder.onSave = { saved.append($0) }
        recorder.beginRecording()
        let responder = try #require(window.firstResponder)
        for (keyCode, characters): (UInt16, String) in [(53, "\u{1b}"), (48, "\t"), (36, "\r"), (51, "\u{7f}")] {
            responder.keyDown(with: try keyEvent(keyCode, characters: characters, window: window))
            #expect(recorder.candidate == HostKeyStroke(keyCode: keyCode))
            #expect(recorder.isRecording)
            #expect(saved.isEmpty)
        }
        let save = try #require(descendants(recorder).compactMap { $0 as? NSButton }.first { $0.identifier?.rawValue == "shortcut.save" })
        save.performClick(nil)
        #expect(saved == [HostKeyStroke(keyCode: 51)])
        #expect(!recorder.isRecording)
    }

    @Test func commandEquivalentIsConsumedWithoutApplyingCandidateAndCancelDiscards() throws {
        _ = NSApplication.shared
        let window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 650, height: 180),
                              styleMask: [.titled], backing: .buffered, defer: false)
        window.isReleasedWhenClosed = false
        let recorder = ShortcutRecorderView(frame: .zero)
        window.contentView = recorder
        defer { recorder.cancelRecording(); window.close() }
        var saved = false
        recorder.onSave = { _ in saved = true }
        recorder.beginRecording()
        let capture = try #require(window.firstResponder as? NSView)
        let event = try keyEvent(40, characters: "k", modifiers: .command, window: window)
        #expect(capture.performKeyEquivalent(with: event))
        #expect(recorder.candidate == HostKeyStroke(keyCode: 40, modifiers: .command))
        #expect(!saved)
        recorder.cancelRecording()
        #expect(recorder.candidate == nil)
        #expect(!recorder.isRecording)
    }

    @Test func reservedCandidateCannotBeSaved() throws {
        _ = NSApplication.shared
        let window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 650, height: 180),
                              styleMask: [.titled], backing: .buffered, defer: false)
        window.isReleasedWhenClosed = false
        let recorder = ShortcutRecorderView(frame: .zero)
        window.contentView = recorder
        defer { recorder.cancelRecording(); window.close() }
        recorder.validate = { _ in "Reserved" }
        var saved = false
        recorder.onSave = { _ in saved = true }
        recorder.beginRecording()
        try #require(window.firstResponder).keyDown(with: try keyEvent(12, characters: "q", modifiers: .command, window: window))
        let save = try #require(descendants(recorder).compactMap { $0 as? NSButton }.first { $0.identifier?.rawValue == "shortcut.save" })
        #expect(!save.isEnabled)
        save.performClick(nil)
        #expect(!saved)
    }

    private func descendants(_ view: NSView) -> [NSView] {
        view.subviews.flatMap { [$0] + descendants($0) }
    }

    private func keyEvent(_ code: UInt16, characters: String, modifiers: NSEvent.ModifierFlags = [], window: NSWindow) throws -> NSEvent {
        try #require(NSEvent.keyEvent(with: .keyDown, location: .zero, modifierFlags: modifiers,
            timestamp: 0, windowNumber: window.windowNumber, context: nil, characters: characters,
            charactersIgnoringModifiers: characters, isARepeat: false, keyCode: code))
    }
}
