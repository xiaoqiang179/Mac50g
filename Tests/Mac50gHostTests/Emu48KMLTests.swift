import Emu48LegacyCore
import Foundation
import Testing
@testable import Mac50gHost

struct Emu48KMLTests {
    @Test func runnableModelRequiresCompatibleModelAndClass() throws {
        let fixture = try KMLFixture()
        let cases: [(String, String, HPEmu48LegacyModel?)] = [
            ("G", "", HPEmu48LegacyModel48GX), ("G", "Class 0", HPEmu48LegacyModel48GX),
            ("Q", "Class 50", HPEmu48LegacyModel50g), ("G", "Class 50", nil),
            ("Q", "", nil), ("Q", "Class 49", nil), ("X", "", nil), ("S", "", nil)
        ]
        for (model, declaration, expected) in cases {
            let url = try fixture.write("Global\n Model \"\(model)\"\n \(declaration)\nEnd\n",
                                        named: "model.kml")
            let skin = try Emu48KMLParser().parse(url: url)
            #expect(skin.calculatorModel == expected)
        }
    }

    @Test
    func parsesLegacyBlocksIncludesLocaleAndResources() throws {
        let fixture = try KMLFixture()
        try fixture.write(
            """
            Author "Included Author"
            Color 7 1 2 3
            """,
            named: "global.inc"
        )
        let url = try fixture.write(
            """
            # Emu48-compatible KML fixture
            Global
              Title "HP 50g \\"Classic\\""
              Include "global.inc"
              Hardware "Windows"
              Model "Q"
              Class 50
              Rom "rom.49g"
              Bitmap "skin.bmp"
              Patch "fix.pat"
              Scale 2 1
            End

            Locale 1033
              Scancode 65
                Map 65 9
              End
            End

            Background
              Offset 10 20
              Size 200 300
            End

            Lcd
              Offset 30 40
              Zoomxy 2 3
              Color 0 10 20 30
              Color 32 200 210 220
            End

            Annunciator 1
              Offset 31 41
              Down 400 500
              Size 5 6
            End

            Button 9
              Type 0
              Offset 50 60
              Down 70 80
              Size 20 10
              OutIn 3 8
            End
            """,
            named: "classic.kml"
        )

        let skin = try Emu48KMLParser(keyboardLocaleID: 1033).parse(url: url)

        #expect(skin.title == "HP 50g \"Classic\"")
        #expect(skin.author == "Included Author")
        #expect(skin.model == "Q")
        #expect(skin.calculatorClass == 50)
        #expect(skin.romURL == fixture.url.appendingPathComponent("rom.49g"))
        #expect(skin.bitmapURL == fixture.url.appendingPathComponent("skin.bmp"))
        #expect(skin.patchURLs == [fixture.url.appendingPathComponent("fix.pat")])
        #expect(skin.background == Emu48KMLRect(x: 10, y: 20, width: 200, height: 300))
        #expect(skin.preferredSize == Emu48KMLSize(width: 400, height: 600))
        #expect(skin.display.origin == Emu48KMLPoint(x: 30, y: 40))
        #expect(skin.display.zoomX == 2)
        #expect(skin.display.zoomY == 3)
        #expect(skin.buttons[0].frame == Emu48KMLRect(x: 50, y: 60, width: 20, height: 10))
        #expect(skin.annunciators[0].frame == Emu48KMLRect(x: 31, y: 41, width: 5, height: 6))
        #expect(skin.scancodes[65] == [.map(scancode: 65, button: 9)])
    }

    @Test
    func resolvesLCDColorsWithoutUsingBackgroundAsMissingForeground() {
        let background = Emu48KMLColor(red: 233, green: 233, blue: 233)
        let foreground = Emu48KMLColor(red: 12, green: 34, blue: 56)
        let explicitBackground = Emu48KMLColor(red: 210, green: 220, blue: 230)
        let display = Emu48KMLDisplay(
            origin: Emu48KMLPoint(x: 0, y: 0),
            zoomX: 1,
            zoomY: 1,
            annunciatorBitmapURL: nil,
            colors: [0: background, 12: foreground, 44: explicitBackground]
        )

        let missingForeground = display.resolvedColors(contrast: 7)
        #expect(missingForeground.background == background)
        #expect(missingForeground.foreground == Emu48KMLColor(red: 20, green: 31, blue: 20))

        let explicit = display.resolvedColors(contrast: 12)
        #expect(explicit.background == explicitBackground)
        #expect(explicit.foreground == foreground)

        let displayOff = display.resolvedColors(contrast: 0)
        #expect(displayOff.background == background)
        #expect(displayOff.foreground == background)
    }

    @Test
    func runtimeExecutesScancodesFlagsMemoryAndButtonMatrix() throws {
        let fixture = try KMLFixture()
        let url = try fixture.write(
            """
            Global
              Model "Q"
              Rom "rom.49g"
              Bitmap "skin.bmp"
            End
            Background
              Size 100 100
            End
            Button 1
              Offset 0 0
              Size 20 20
              OnDown
                IfMem 123 15 3
                  SetFlag 2
                  Press 2
                Else
                  Press 3
                End
              End
              OnUp
                Release 2
                Release 3
              End
            End
            Button 2
              Offset 20 0
              Size 20 20
              OutIn 4 8
            End
            Button 3
              Offset 40 0
              Size 20 20
              OutIn 5 16
            End
            Scancode 65
              IfPressed 65
                Press 1
              Else
                Release 1
              End
            End
            """,
            named: "runtime.kml"
        )
        let skin = try Emu48KMLParser().parse(url: url)
        let runtime = Emu48KMLRuntime(skin: skin)
        var matrixEvents: [(Int, Int, Bool)] = []
        runtime.peekMemory = { $0 == 123 ? 3 : 0 }
        runtime.onMatrixChange = { matrixEvents.append(($0, $1, $2)) }

        runtime.runScancode(65, pressed: true)
        runtime.runScancode(65, pressed: false)

        #expect(matrixEvents.count == 2)
        #expect(matrixEvents[0].0 == 4)
        #expect(matrixEvents[0].1 == 8)
        #expect(matrixEvents[0].2)
        #expect(matrixEvents[1].0 == 4)
        #expect(matrixEvents[1].1 == 8)
        #expect(!matrixEvents[1].2)
        #expect(!runtime.isButtonPressed(at: 0))
        #expect(!runtime.isButtonPressed(at: 1))
    }

    @Test
    func matrixEventsIdentifyButtonsWithAliasedAndOverlappingMasks() throws {
        let fixture = try KMLFixture()
        let url = try fixture.writeRuntime(
            """
            Button 11
              OutIn 4 8
            End
            Button 29
              OutIn 4 8
            End
            Button 42
              OutIn 4 24
            End
            Scancode 65
              Map 65 11
            End
            Scancode 66
              Map 66 29
            End
            Scancode 67
              Map 67 42
            End
            """
        )
        let runtime = Emu48KMLRuntime(skin: try Emu48KMLParser().parse(url: url))
        var events: [KMLMatrixEvent] = []
        var legacyEvents = 0
        runtime.onButtonMatrixChange = { events.append(.init($0, $1, $2, $3)) }
        runtime.onMatrixChange = { _, _, _ in legacyEvents += 1 }

        runtime.runScancode(65, pressed: true)
        runtime.runScancode(65, pressed: true)
        runtime.runScancode(66, pressed: true)
        runtime.runScancode(67, pressed: true)
        runtime.runScancode(66, pressed: false)
        runtime.runScancode(65, pressed: false)
        runtime.runScancode(67, pressed: false)

        // Preserve upstream per-button edges so the host can track overlapping sources independently by ID.
        #expect(events == [
            .init(11, 4, 8, true), .init(29, 4, 8, true), .init(42, 4, 24, true),
            .init(29, 4, 8, false), .init(11, 4, 8, false), .init(42, 4, 24, false)
        ])
        #expect(legacyEvents == 0)
    }

    @Test
    func resetInputClearsVirtualKeysAndButtonsWithoutRunningScriptsOrResettingFlags() throws {
        let fixture = try KMLFixture()
        let url = try fixture.writeRuntime(
            """
            Button 10
              Virtual
              Offset 0 0
              Size 20 20
              OnDown
                Press 20
              End
              OnUp
                ResetFlag 2
                Press 30
                MenuItem 99
              End
            End
            Button 20
              OutIn 4 8
            End
            Button 30
              OutIn 5 16
            End
            Scancode 65
              SetFlag 2
              Map 65 20
            End
            Scancode 16
              IfPressed 16
                MenuItem 1
              Else
                MenuItem 2
              End
            End
            Scancode 67
              IfFlag 2
                MenuItem 3
              End
              IfPressed 65
                MenuItem 4
              Else
                MenuItem 5
              End
              IfPressed 16
                MenuItem 6
              Else
                MenuItem 7
              End
            End
            """
        )
        let runtime = Emu48KMLRuntime(skin: try Emu48KMLParser().parse(url: url))
        var events: [KMLMatrixEvent] = []
        var menuItems: [Int] = []
        runtime.onButtonMatrixChange = { events.append(.init($0, $1, $2, $3)) }
        runtime.onMenuItem = { menuItems.append($0) }
        runtime.runScancode(65, pressed: true)
        runtime.runScancode(16, pressed: true)
        runtime.mouseDown(at: Emu48KMLPoint(x: 5, y: 5))
        menuItems.removeAll()

        runtime.resetInput()
        runtime.resetInput()

        #expect(events == [.init(20, 4, 8, true), .init(20, 4, 8, false)])
        #expect(menuItems.isEmpty)
        #expect(runtime.skin.buttons.indices.allSatisfy { !runtime.isButtonPressed(at: $0) })

        runtime.mouseMoved(to: Emu48KMLPoint(x: 5, y: 5), leftButtonDown: true)
        runtime.mouseUp(at: Emu48KMLPoint(x: 5, y: 5))
        runtime.runScancode(67, pressed: true)
        #expect(menuItems == [3, 5, 7])
        #expect(events.count == 2)

        runtime.runScancode(65, pressed: true)
        runtime.runScancode(65, pressed: false)
        #expect(events.suffix(2) == [.init(20, 4, 8, true), .init(20, 4, 8, false)])
    }

    @Test
    func resetInputCancelsNoHoldHighlightWithoutCompletingClick() throws {
        let fixture = try KMLFixture()
        let url = try fixture.writeRuntime(
            """
            Button 7
              NoHold
              Offset 10 10
              Size 20 20
              OnUp
                MenuItem 2
              End
            End
            Button 9
              NoHold
              Offset 40 10
              Size 20 20
              OutIn 4 8
            End
            Scancode 65
              Map 65 9
            End
            """
        )
        let runtime = Emu48KMLRuntime(skin: try Emu48KMLParser().parse(url: url))
        var events: [KMLMatrixEvent] = []
        var menuItems: [Int] = []
        runtime.onButtonMatrixChange = { events.append(.init($0, $1, $2, $3)) }
        runtime.onMenuItem = { menuItems.append($0) }

        for point in [Emu48KMLPoint(x: 15, y: 15), Emu48KMLPoint(x: 45, y: 15)] {
            runtime.mouseDown(at: point)
            runtime.resetInput()
            runtime.mouseMoved(to: point, leftButtonDown: true)
            runtime.mouseUp(at: point)
        }

        #expect(menuItems.isEmpty)
        #expect(events.isEmpty)
        #expect(runtime.skin.buttons.indices.allSatisfy { !runtime.isButtonPressed(at: $0) })

        // NoHold affects mouse clicks only. Scancode Press/Map must still press the matrix.
        runtime.runScancode(65, pressed: true)
        runtime.resetInput()
        #expect(events == [.init(9, 4, 8, true), .init(9, 4, 8, false)])
    }

    @Test
    func parsesCRLFLineEndings() throws {
        let fixture = try KMLFixture()
        // Write a KML with Windows-style CRLF line endings
        let raw = "Global\r\n  Model \"Q\"\r\n  Rom \"test.rom\"\r\n  Bitmap \"skin.bmp\"\r\nEnd\r\nBackground\r\n  Size 200 100\r\nEnd\r\nLcd\r\n  Zoom 2\r\nEnd\r\n"
        let url = try fixture.write(raw, named: "crlf.kml")
        let skin = try Emu48KMLParser().parse(url: url)
        #expect(skin.model == "Q")
        #expect(skin.background.size.width == 200)
        #expect(skin.background.size.height == 100)
        #expect(skin.display.zoomX == 2)
    }

    @Test
    func noHoldMouseButtonMatchesOriginalReleaseOnlySemantics() throws {
        let fixture = try KMLFixture()
        let url = try fixture.write(
            """
            Global
              Model "Q"
              Rom "rom.49g"
              Bitmap "skin.bmp"
            End
            Background
              Size 100 100
            End
            Button 7
              NoHold
              Offset 10 10
              Size 20 20
              OnDown
                MenuItem 1
              End
              OnUp
                MenuItem 2
              End
            End
            """,
            named: "nohold.kml"
        )
        let runtime = Emu48KMLRuntime(skin: try Emu48KMLParser().parse(url: url))
        var menuItems: [Int] = []
        runtime.onMenuItem = { menuItems.append($0) }

        runtime.mouseDown(at: Emu48KMLPoint(x: 15, y: 15))
        #expect(runtime.isButtonPressed(at: 0))
        #expect(menuItems.isEmpty)
        runtime.mouseUp(at: Emu48KMLPoint(x: 15, y: 15))

        #expect(menuItems == [2])
        #expect(!runtime.isButtonPressed(at: 0))
    }
}

private struct KMLMatrixEvent: Equatable {
    let buttonID: Int
    let output: Int
    let input: Int
    let pressed: Bool

    init(_ buttonID: Int, _ output: Int, _ input: Int, _ pressed: Bool) {
        self.buttonID = buttonID
        self.output = output
        self.input = input
        self.pressed = pressed
    }
}

private struct KMLFixture {
    let url: URL

    init() throws {
        url = FileManager.default.temporaryDirectory
            .appendingPathComponent("Mac50g-KML-\(UUID().uuidString)", isDirectory: true)
        try FileManager.default.createDirectory(at: url, withIntermediateDirectories: true)
    }

    @discardableResult
    func write(_ contents: String, named name: String) throws -> URL {
        let fileURL = url.appendingPathComponent(name)
        try contents.write(to: fileURL, atomically: true, encoding: .utf8)
        return fileURL
    }

    func writeRuntime(_ contents: String) throws -> URL {
        try write(
            """
            Global
              Model "Q"
              Rom "rom.49g"
              Bitmap "skin.bmp"
            End
            Background
              Size 100 100
            End
            \(contents)
            """,
            named: "runtime.kml"
        )
    }
}
