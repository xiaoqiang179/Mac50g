// Swift implementation of the token, block, and action semantics from Emu48
// KML.C/KML.H, adapted to a platform-independent host model.
// SPDX-License-Identifier: GPL-2.0-or-later

import Emu48LegacyCore
import Foundation

public struct Emu48KMLPoint: Equatable, Sendable {
    public let x: Int
    public let y: Int

    public init(x: Int, y: Int) {
        self.x = x
        self.y = y
    }
}

public struct Emu48KMLSize: Equatable, Sendable {
    public let width: Int
    public let height: Int

    public init(width: Int, height: Int) {
        self.width = width
        self.height = height
    }
}

public struct Emu48KMLRect: Equatable, Sendable {
    public let origin: Emu48KMLPoint
    public let size: Emu48KMLSize

    public init(x: Int, y: Int, width: Int, height: Int) {
        origin = Emu48KMLPoint(x: x, y: y)
        size = Emu48KMLSize(width: width, height: height)
    }

    public func contains(_ point: Emu48KMLPoint) -> Bool {
        point.x >= origin.x && point.y >= origin.y &&
            point.x < origin.x + size.width &&
            point.y < origin.y + size.height
    }
}

public struct Emu48KMLColor: Equatable, Sendable {
    public let red: UInt8
    public let green: UInt8
    public let blue: UInt8

    public init(red: UInt8, green: UInt8, blue: UInt8) {
        self.red = red
        self.green = green
        self.blue = blue
    }
}

public struct Emu48KMLButtonFlags: OptionSet, Sendable {
    public let rawValue: UInt8

    public init(rawValue: UInt8) {
        self.rawValue = rawValue
    }

    public static let noHold = Emu48KMLButtonFlags(rawValue: 1 << 0)
    public static let virtual = Emu48KMLButtonFlags(rawValue: 1 << 1)
}

public indirect enum Emu48KMLAction: Equatable, Sendable {
    case map(scancode: Int, button: Int)
    case press(button: Int)
    case release(button: Int)
    case menuItem(Int)
    case systemItem(Int)
    case setFlag(Int)
    case resetFlag(Int)
    case toggleFlag(Int)
    case ifPressed(Int, then: [Emu48KMLAction], else: [Emu48KMLAction])
    case ifFlag(Int, then: [Emu48KMLAction], else: [Emu48KMLAction])
    case ifMemory(
        address: UInt32,
        mask: UInt8,
        value: UInt8,
        then: [Emu48KMLAction],
        else: [Emu48KMLAction]
    )
}

public struct Emu48KMLButton: Equatable, Sendable {
    public let id: Int
    public let type: Int
    public let frame: Emu48KMLRect
    public let downOrigin: Emu48KMLPoint
    public let output: Int
    public let input: Int
    public let flags: Emu48KMLButtonFlags
    public let onDown: [Emu48KMLAction]
    public let onUp: [Emu48KMLAction]
}

public struct Emu48KMLAnnunciator: Equatable, Sendable {
    public let id: Int
    public let frame: Emu48KMLRect
    public let downOrigin: Emu48KMLPoint
}

public struct Emu48KMLDisplay: Equatable, Sendable {
    public let origin: Emu48KMLPoint
    public let zoomX: Int
    public let zoomY: Int
    public let annunciatorBitmapURL: URL?
    public let colors: [Int: Emu48KMLColor]

    public func resolvedColors(
        contrast: UInt8
    ) -> (foreground: Emu48KMLColor, background: Emu48KMLColor) {
        let colorIndex = Int(contrast)
        let background = colors[colorIndex + 32]
            ?? colors[0]
            ?? Emu48KMLColor(red: 184, green: 199, blue: 153)
        let foreground = colors[colorIndex]
            ?? Emu48KMLColor(red: 20, green: 31, blue: 20)
        return (foreground, background)
    }
}

public struct Emu48KMLSkin: Sendable {
    public let sourceURL: URL
    public let title: String?
    public let author: String?
    public let hardware: String?
    public let model: Character?
    public let calculatorClass: Int?
    public let debug: Bool
    public let bitmapURL: URL?
    public let iconURL: URL?
    public let romURL: URL?
    public let patchURLs: [URL]
    public let transparencyTolerance: Int
    public let transparencyColor: Emu48KMLColor?
    public let background: Emu48KMLRect
    public let display: Emu48KMLDisplay
    public let scaleNumerator: Int
    public let scaleDenominator: Int
    public let buttons: [Emu48KMLButton]
    public let annunciators: [Emu48KMLAnnunciator]
    public let scancodes: [Int: [Emu48KMLAction]]

    /// Follow FILES.C/KML.C by treating an omitted Class as 0. Return only enabled runtime configurations.
    package var calculatorModel: HPEmu48LegacyModel? {
        switch (model, calculatorClass ?? 0) {
        case ("G", 0): HPEmu48LegacyModel48GX
        case ("Q", 50): HPEmu48LegacyModel50g
        default: nil
        }
    }

    public var preferredSize: Emu48KMLSize {
        let numerator = scaleNumerator > 0 && scaleDenominator > 0
            ? scaleNumerator
            : 1
        let denominator = scaleNumerator > 0 && scaleDenominator > 0
            ? scaleDenominator
            : 1
        return Emu48KMLSize(
            width: background.size.width * numerator / denominator,
            height: background.size.height * numerator / denominator
        )
    }
}

public enum Emu48KMLParserError: LocalizedError, Equatable {
    case unreadableFile(String)
    case invalidEncoding(String)
    case unterminatedString(String, Int)
    case unknownToken(String, String, Int)
    case invalidParameters(String, String, Int)
    case unexpectedEnd(String, Int)
    case missingEnd(String, Int)
    case recursiveInclude(String)
    case invalidStructure(String, Int)

    public var errorDescription: String? {
        switch self {
        case .unreadableFile(let path):
            return "Cannot read KML file: \(path)"
        case .invalidEncoding(let path):
            return "KML text is not UTF-8, Windows-1252, or ISO Latin-1: \(path)"
        case .unterminatedString(let path, let line):
            return "Unterminated KML string at \(path):\(line)"
        case .unknownToken(let token, let path, let line):
            return "Unknown KML token \(token) at \(path):\(line)"
        case .invalidParameters(let token, let path, let line):
            return "Invalid parameters for KML token \(token) at \(path):\(line)"
        case .unexpectedEnd(let path, let line):
            return "Unexpected End at \(path):\(line)"
        case .missingEnd(let path, let line):
            return "Missing End for KML block starting at \(path):\(line)"
        case .recursiveInclude(let path):
            return "Recursive KML Include detected: \(path)"
        case .invalidStructure(let path, let line):
            return "Invalid nested KML command structure at \(path):\(line)"
        }
    }
}

public final class Emu48KMLParser {
    private enum ParameterType {
        case integer
        case string
    }

    private enum Atom: Equatable {
        case integer(Int)
        case string(String)
        case word(String)
    }

    private struct SourceLine {
        let atoms: [Atom]
        let number: Int
        let sourceURL: URL
    }

    private struct RawInstruction {
        let name: String
        let arguments: [Atom]
        let line: SourceLine
    }

    private struct RawBlock {
        let name: String
        let id: Int?
        let instructions: [RawInstruction]
        let line: SourceLine
    }

    private indirect enum RawNode {
        case instruction(RawInstruction)
        case block(
            RawInstruction,
            body: [RawNode],
            elseBody: [RawNode]
        )
    }

    private enum NodeTerminator: Equatable {
        case end
        case `else`
        case eof
    }

    private static let blockNames: Set<String> = [
        "Annunciator", "Background", "Button", "Global", "Lcd", "Scancode"
    ]
    private static let nestedBlockNames: Set<String> = [
        "IfFlag", "IfMem", "IfPressed", "OnDown", "OnUp"
    ]
    private static let schemas: [String: [ParameterType]] = [
        "Annunciator": [.integer], "Background": [], "IfPressed": [.integer],
        "ResetFlag": [.integer], "Scancode": [.integer],
        "Hardware": [.string], "MenuItem": [.integer], "SysItem": [.integer],
        "SetFlag": [.integer], "Release": [.integer], "Virtual": [],
        "Include": [.string], "NotFlag": [.integer], "Menubar": [.integer],
        "Global": [], "Author": [.string], "Bitmap": [.string],
        "Offset": [.integer, .integer], "Zoomxy": [.integer, .integer],
        "Button": [.integer], "IfFlag": [.integer], "OnDown": [],
        "NoHold": [], "Locale": [.integer], "Topbar": [.integer],
        "Title": [.string], "OutIn": [.integer, .integer], "Patch": [.string],
        "Print": [.string], "Debug": [.integer],
        "Color": [.integer, .integer, .integer, .integer], "Model": [.string],
        "Class": [.integer], "Press": [.integer],
        "IfMem": [.integer, .integer, .integer],
        "Scale": [.integer, .integer], "Type": [.integer],
        "Size": [.integer, .integer], "Zoom": [.integer],
        "Down": [.integer, .integer], "Else": [], "OnUp": [],
        "Icon": [.string], "Map": [.integer, .integer], "Rom": [.string],
        "Vga": [.integer], "Lcd": [], "End": []
    ]

    private let keyboardLocaleID: UInt16
    private var rootDirectory = URL(fileURLWithPath: "/")
    private var activeIncludes: Set<URL> = []
    private var localeIncluded = false

    public init(keyboardLocaleID: UInt16? = nil) {
        self.keyboardLocaleID = keyboardLocaleID ?? Self.currentWindowsLocaleID()
    }

    public func parse(url: URL) throws -> Emu48KMLSkin {
        let standardizedURL = url.standardizedFileURL
        rootDirectory = standardizedURL.deletingLastPathComponent()
        activeIncludes.removeAll()
        localeIncluded = false
        let blocks = try parseBlockFile(standardizedURL, includeContent: true)
        return try makeSkin(sourceURL: standardizedURL, blocks: blocks)
    }

    private func parseBlockFile(
        _ url: URL,
        includeContent: Bool
    ) throws -> [RawBlock] {
        let standardizedURL = url.standardizedFileURL
        guard activeIncludes.insert(standardizedURL).inserted else {
            throw Emu48KMLParserError.recursiveInclude(standardizedURL.path)
        }
        defer { activeIncludes.remove(standardizedURL) }
        let lines = try scan(url: standardizedURL)
        var index = 0
        let result = try parseBlocks(
            lines,
            index: &index,
            includeContent: includeContent,
            stopAtEnd: false
        )
        return result.blocks
    }

    private func parseBlocks(
        _ lines: [SourceLine],
        index: inout Int,
        includeContent: Bool,
        stopAtEnd: Bool
    ) throws -> (blocks: [RawBlock], ended: Bool) {
        var blocks: [RawBlock] = []
        while index < lines.count {
            let line = lines[index]
            index += 1
            guard !line.atoms.isEmpty else { continue }
            let statement = try instruction(from: line)
            if statement.name == "End" {
                if stopAtEnd { return (blocks, true) }
                throw Emu48KMLParserError.unexpectedEnd(
                    line.sourceURL.path,
                    line.number
                )
            }
            if statement.name == "Include" {
                let filename = string(statement.arguments[0])
                let included = try parseBlockFile(
                    resolve(filename),
                    includeContent: includeContent
                )
                if includeContent { blocks.append(contentsOf: included) }
                continue
            }
            if statement.name == "Locale" {
                let requested = UInt16(truncatingIfNeeded: integer(statement.arguments[0]))
                let matches = localeMatches(requested)
                let shouldInclude = includeContent && !localeIncluded && matches
                let nested = try parseBlocks(
                    lines,
                    index: &index,
                    includeContent: shouldInclude,
                    stopAtEnd: true
                )
                guard nested.ended else {
                    throw Emu48KMLParserError.missingEnd(
                        line.sourceURL.path,
                        line.number
                    )
                }
                if shouldInclude {
                    blocks.append(contentsOf: nested.blocks)
                    localeIncluded = true
                }
                continue
            }
            guard Self.blockNames.contains(statement.name) else {
                throw Emu48KMLParserError.unknownToken(
                    statement.name,
                    line.sourceURL.path,
                    line.number
                )
            }
            let body = try parseBody(
                lines,
                index: &index,
                owner: statement,
                requireEnd: true
            )
            if includeContent {
                blocks.append(RawBlock(
                    name: statement.name,
                    id: statement.arguments.first.map(integer),
                    instructions: body,
                    line: line
                ))
            }
        }
        return (blocks, false)
    }

    private func parseBody(
        _ lines: [SourceLine],
        index: inout Int,
        owner: RawInstruction,
        requireEnd: Bool
    ) throws -> [RawInstruction] {
        var body: [RawInstruction] = []
        var level = 0
        while index < lines.count {
            let line = lines[index]
            index += 1
            guard !line.atoms.isEmpty else { continue }
            let statement = try instruction(from: line)
            if statement.name == "Include" {
                let included = try parseBodyFile(resolve(string(statement.arguments[0])))
                body.append(contentsOf: included)
                continue
            }
            if statement.name == "End" {
                if level == 0 { return body }
                level -= 1
                body.append(statement)
                continue
            }
            if Self.nestedBlockNames.contains(statement.name) { level += 1 }
            body.append(statement)
        }
        if requireEnd {
            throw Emu48KMLParserError.missingEnd(
                owner.line.sourceURL.path,
                owner.line.number
            )
        }
        return body
    }

    private func parseBodyFile(_ url: URL) throws -> [RawInstruction] {
        let standardizedURL = url.standardizedFileURL
        guard activeIncludes.insert(standardizedURL).inserted else {
            throw Emu48KMLParserError.recursiveInclude(standardizedURL.path)
        }
        defer { activeIncludes.remove(standardizedURL) }
        let lines = try scan(url: standardizedURL)
        let syntheticLine = SourceLine(
            atoms: [.word("Include")],
            number: 1,
            sourceURL: standardizedURL
        )
        let owner = RawInstruction(name: "Include", arguments: [], line: syntheticLine)
        var index = 0
        return try parseBody(lines, index: &index, owner: owner, requireEnd: false)
    }

    private func instruction(from line: SourceLine) throws -> RawInstruction {
        guard case .word(let name) = line.atoms[0],
              let schema = Self.schemas[name] else {
            let name: String
            if case .word(let word) = line.atoms[0] { name = word } else { name = "<value>" }
            throw Emu48KMLParserError.unknownToken(
                name,
                line.sourceURL.path,
                line.number
            )
        }
        let arguments = Array(line.atoms.dropFirst())
        guard arguments.count == schema.count else {
            throw Emu48KMLParserError.invalidParameters(
                name,
                line.sourceURL.path,
                line.number
            )
        }
        for (argument, expected) in zip(arguments, schema) {
            switch (argument, expected) {
            case (.integer, .integer), (.string, .string): break
            default:
                throw Emu48KMLParserError.invalidParameters(
                    name,
                    line.sourceURL.path,
                    line.number
                )
            }
        }
        return RawInstruction(name: name, arguments: arguments, line: line)
    }

    private func makeSkin(sourceURL: URL, blocks: [RawBlock]) throws -> Emu48KMLSkin {
        var title: String?
        var author: String?
        var hardware: String?
        var model: Character?
        var calculatorClass: Int?
        var debug = true
        var bitmapURL: URL?
        var iconURL: URL?
        var romURL: URL?
        var patchURLs: [URL] = []
        var transparencyTolerance = 0
        var transparencyColor: Emu48KMLColor?
        var scaleNumerator = 0
        var scaleDenominator = 0

        var backgroundX = 0
        var backgroundY = 0
        var backgroundWidth = 256
        var backgroundHeight = 0
        var lcdX = 0
        var lcdY = 0
        var zoomX = 1
        var zoomY = 1
        var annunciatorBitmapURL: URL?
        var colors: [Int: Emu48KMLColor] = [:]
        var buttons: [Emu48KMLButton] = []
        var annunciators: [Emu48KMLAnnunciator] = []
        var scancodes: [Int: [Emu48KMLAction]] = [:]

        for block in blocks {
            var nodeIndex = 0
            let parsed = try parseNodes(block.instructions, index: &nodeIndex, stopAtEnd: false)
            guard parsed.terminator == .eof else {
                throw Emu48KMLParserError.invalidStructure(
                    block.line.sourceURL.path,
                    block.line.number
                )
            }
            switch block.name {
            case "Global":
                for node in parsed.nodes {
                    guard case .instruction(let line) = node else { continue }
                    switch line.name {
                    case "Title": title = string(line.arguments[0])
                    case "Author": author = string(line.arguments[0])
                    case "Hardware": hardware = string(line.arguments[0])
                    case "Model": model = string(line.arguments[0]).first
                    case "Class": calculatorClass = integer(line.arguments[0])
                    case "Debug": debug = integer(line.arguments[0]) & 1 != 0
                    case "Bitmap" where bitmapURL == nil:
                        bitmapURL = resolve(string(line.arguments[0]))
                    case "Icon": iconURL = resolve(string(line.arguments[0]))
                    case "Rom" where romURL == nil:
                        romURL = resolve(string(line.arguments[0]))
                    case "Patch": patchURLs.append(resolve(string(line.arguments[0])))
                    case "Color":
                        transparencyTolerance = integer(line.arguments[0])
                        transparencyColor = color(
                            red: integer(line.arguments[1]),
                            green: integer(line.arguments[2]),
                            blue: integer(line.arguments[3])
                        )
                    case "Scale":
                        scaleNumerator = integer(line.arguments[0])
                        scaleDenominator = integer(line.arguments[1])
                    default: break
                    }
                }
            case "Background":
                for line in plainInstructions(parsed.nodes) {
                    switch line.name {
                    case "Offset":
                        backgroundX = integer(line.arguments[0])
                        backgroundY = integer(line.arguments[1])
                    case "Size":
                        backgroundWidth = integer(line.arguments[0])
                        backgroundHeight = integer(line.arguments[1])
                    default: break
                    }
                }
            case "Lcd":
                for line in plainInstructions(parsed.nodes) {
                    switch line.name {
                    case "Offset":
                        lcdX = integer(line.arguments[0])
                        lcdY = integer(line.arguments[1])
                    case "Zoom":
                        zoomX = max(integer(line.arguments[0]), 1)
                        zoomY = zoomX
                    case "Zoomxy":
                        zoomX = max(integer(line.arguments[0]), 1)
                        zoomY = max(integer(line.arguments[1]), 1)
                    case "Bitmap" where annunciatorBitmapURL == nil:
                        annunciatorBitmapURL = resolve(string(line.arguments[0]))
                    case "Color":
                        colors[integer(line.arguments[0]) & 0x3F] = color(
                            red: integer(line.arguments[1]),
                            green: integer(line.arguments[2]),
                            blue: integer(line.arguments[3])
                        )
                    default: break
                    }
                }
            case "Annunciator":
                guard let id = block.id, (1...6).contains(id) else { continue }
                var x = 0, y = 0, downX = 0, downY = 0, width = 0, height = 0
                for line in plainInstructions(parsed.nodes) {
                    switch line.name {
                    case "Offset": x = integer(line.arguments[0]); y = integer(line.arguments[1])
                    case "Down": downX = integer(line.arguments[0]); downY = integer(line.arguments[1])
                    case "Size": width = integer(line.arguments[0]); height = integer(line.arguments[1])
                    default: break
                    }
                }
                annunciators.append(Emu48KMLAnnunciator(
                    id: id,
                    frame: Emu48KMLRect(x: x, y: y, width: width, height: height),
                    downOrigin: Emu48KMLPoint(x: downX, y: downY)
                ))
            case "Button":
                guard buttons.count < 256, let id = block.id else { continue }
                buttons.append(makeButton(id: id, nodes: parsed.nodes))
            case "Scancode":
                guard let id = block.id else { continue }
                scancodes[id & 0xFF] = actions(from: parsed.nodes)
            default: break
            }
        }

        return Emu48KMLSkin(
            sourceURL: sourceURL,
            title: title,
            author: author,
            hardware: hardware,
            model: model,
            calculatorClass: calculatorClass,
            debug: debug,
            bitmapURL: bitmapURL,
            iconURL: iconURL,
            romURL: romURL,
            patchURLs: patchURLs,
            transparencyTolerance: transparencyTolerance,
            transparencyColor: transparencyColor,
            background: Emu48KMLRect(
                x: backgroundX,
                y: backgroundY,
                width: backgroundWidth,
                height: backgroundHeight
            ),
            display: Emu48KMLDisplay(
                origin: Emu48KMLPoint(x: lcdX, y: lcdY),
                zoomX: zoomX,
                zoomY: zoomY,
                annunciatorBitmapURL: annunciatorBitmapURL,
                colors: colors
            ),
            scaleNumerator: scaleNumerator,
            scaleDenominator: scaleDenominator,
            buttons: buttons,
            annunciators: annunciators,
            scancodes: scancodes
        )
    }

    private func makeButton(id: Int, nodes: [RawNode]) -> Emu48KMLButton {
        var type = 0, x = 0, y = 0, downX = 0, downY = 0
        var width = 0, height = 0, output = 0, input = 0
        var flags: Emu48KMLButtonFlags = []
        var onDown: [Emu48KMLAction] = []
        var onUp: [Emu48KMLAction] = []
        for node in nodes {
            switch node {
            case .instruction(let line):
                switch line.name {
                case "Type": type = integer(line.arguments[0])
                case "Offset": x = integer(line.arguments[0]); y = integer(line.arguments[1])
                case "Down": downX = integer(line.arguments[0]); downY = integer(line.arguments[1])
                case "Size": width = integer(line.arguments[0]); height = integer(line.arguments[1])
                case "OutIn": output = integer(line.arguments[0]); input = integer(line.arguments[1])
                case "NoHold": flags = .noHold
                case "Virtual": flags = .virtual
                default: break
                }
            case .block(let line, let body, _):
                if line.name == "OnDown" { onDown = actions(from: body) }
                if line.name == "OnUp" { onUp = actions(from: body) }
            }
        }
        return Emu48KMLButton(
            id: id,
            type: type,
            frame: Emu48KMLRect(x: x, y: y, width: width, height: height),
            downOrigin: Emu48KMLPoint(x: downX, y: downY),
            output: output,
            input: input,
            flags: flags,
            onDown: onDown,
            onUp: onUp
        )
    }

    private func parseNodes(
        _ instructions: [RawInstruction],
        index: inout Int,
        stopAtEnd: Bool
    ) throws -> (nodes: [RawNode], terminator: NodeTerminator) {
        var nodes: [RawNode] = []
        while index < instructions.count {
            let line = instructions[index]
            index += 1
            if line.name == "End" {
                if stopAtEnd { return (nodes, .end) }
                throw Emu48KMLParserError.invalidStructure(
                    line.line.sourceURL.path,
                    line.line.number
                )
            }
            if line.name == "Else" {
                if stopAtEnd { return (nodes, .else) }
                throw Emu48KMLParserError.invalidStructure(
                    line.line.sourceURL.path,
                    line.line.number
                )
            }
            if Self.nestedBlockNames.contains(line.name) {
                let first = try parseNodes(instructions, index: &index, stopAtEnd: true)
                var elseNodes: [RawNode] = []
                if first.terminator == .else {
                    let second = try parseNodes(instructions, index: &index, stopAtEnd: true)
                    guard second.terminator == .end else {
                        throw Emu48KMLParserError.invalidStructure(
                            line.line.sourceURL.path,
                            line.line.number
                        )
                    }
                    elseNodes = second.nodes
                } else if first.terminator != .end {
                    throw Emu48KMLParserError.invalidStructure(
                        line.line.sourceURL.path,
                        line.line.number
                    )
                }
                nodes.append(.block(line, body: first.nodes, elseBody: elseNodes))
            } else {
                nodes.append(.instruction(line))
            }
        }
        return (nodes, .eof)
    }

    private func actions(from nodes: [RawNode]) -> [Emu48KMLAction] {
        nodes.compactMap { node in
            switch node {
            case .instruction(let line):
                switch line.name {
                case "Map": return .map(
                    scancode: integer(line.arguments[0]) & 0xFF,
                    button: integer(line.arguments[1])
                )
                case "Press": return .press(button: integer(line.arguments[0]))
                case "Release": return .release(button: integer(line.arguments[0]))
                case "MenuItem": return .menuItem(integer(line.arguments[0]) & 0xFF)
                case "SysItem": return .systemItem(integer(line.arguments[0]))
                case "SetFlag": return .setFlag(integer(line.arguments[0]) & 0x1F)
                case "ResetFlag": return .resetFlag(integer(line.arguments[0]) & 0x1F)
                case "NotFlag": return .toggleFlag(integer(line.arguments[0]) & 0x1F)
                default: return nil
                }
            case .block(let line, let body, let elseBody):
                switch line.name {
                case "IfPressed": return .ifPressed(
                    integer(line.arguments[0]) & 0xFF,
                    then: actions(from: body),
                    else: actions(from: elseBody)
                )
                case "IfFlag": return .ifFlag(
                    integer(line.arguments[0]) & 0x1F,
                    then: actions(from: body),
                    else: actions(from: elseBody)
                )
                case "IfMem": return .ifMemory(
                    address: UInt32(truncatingIfNeeded: integer(line.arguments[0])),
                    mask: UInt8(truncatingIfNeeded: integer(line.arguments[1])),
                    value: UInt8(truncatingIfNeeded: integer(line.arguments[2])),
                    then: actions(from: body),
                    else: actions(from: elseBody)
                )
                default: return nil
                }
            }
        }
    }

    private func plainInstructions(_ nodes: [RawNode]) -> [RawInstruction] {
        nodes.compactMap {
            if case .instruction(let line) = $0 { return line }
            return nil
        }
    }

    private func scan(url: URL) throws -> [SourceLine] {
        guard let data = try? Data(contentsOf: url) else {
            throw Emu48KMLParserError.unreadableFile(url.path)
        }
        guard var text = String(data: data, encoding: .utf8)
            ?? String(data: data, encoding: .windowsCP1252)
            ?? String(data: data, encoding: .isoLatin1) else {
            throw Emu48KMLParserError.invalidEncoding(url.path)
        }
        if text.first == "\u{FEFF}" { text.removeFirst() }

        let characters = Array(text)
        var lines: [SourceLine] = []
        var atoms: [Atom] = []
        var index = 0
        var lineNumber = 1
        func finishLine() {
            lines.append(SourceLine(atoms: atoms, number: lineNumber, sourceURL: url))
            atoms.removeAll(keepingCapacity: true)
            lineNumber += 1
        }

        while index < characters.count {
            let character = characters[index]
            let isNewline = character == "\n" || character == "\r\n"
            if isNewline {
                finishLine()
                index += 1
                continue
            }
            if character == " " || character == "\t" || character == "\r" || isNewline {
                index += 1
                continue
            }
            if character == "#" {
                while index < characters.count,
                      characters[index] != "\n",
                      characters[index] != "\r\n" { index += 1 }
                continue
            }
            if character == "\"" {
                let startLine = lineNumber
                index += 1
                var value = ""
                var terminated = false
                while index < characters.count {
                    let next = characters[index]
                    if next == "\"" {
                        index += 1
                        terminated = true
                        break
                    }
                    if next == "\\", index + 1 < characters.count,
                       characters[index + 1] == "\"" || characters[index + 1] == "\\" {
                        index += 1
                        value.append(characters[index])
                        index += 1
                        continue
                    }
                    value.append(next)
                    if next == "\n" || next == "\r\n" { lineNumber += 1 }
                    index += 1
                }
                guard terminated else {
                    throw Emu48KMLParserError.unterminatedString(url.path, startLine)
                }
                atoms.append(.string(value))
                continue
            }
            var value = ""
            while index < characters.count {
                let next = characters[index]
                if next == " " || next == "\t" || next == "\r" ||
                    next == "\n" || next == "\r\n" || next == "#" { break }
                value.append(next)
                index += 1
            }
            if !value.isEmpty, value.allSatisfy({ $0.isASCII && $0.isNumber }),
               let number = Int(value) {
                atoms.append(.integer(number))
            } else if !value.isEmpty {
                atoms.append(.word(value))
            }
        }
        if !atoms.isEmpty { finishLine() }
        return lines
    }

    private func resolve(_ filename: String) -> URL {
        if filename.hasPrefix("/") { return URL(fileURLWithPath: filename).standardizedFileURL }
        return rootDirectory.appendingPathComponent(filename).standardizedFileURL
    }

    private func localeMatches(_ requested: UInt16) -> Bool {
        let sublanguage = requested >> 10
        let primary = requested & 0x03FF
        if sublanguage == 0 {
            return primary == 0 ? keyboardLocaleID == 0 :
                (keyboardLocaleID & 0x03FF) == primary
        }
        return requested == keyboardLocaleID
    }

    private func integer(_ atom: Atom) -> Int {
        if case .integer(let value) = atom { return value }
        return 0
    }

    private func string(_ atom: Atom) -> String {
        if case .string(let value) = atom { return value }
        return ""
    }

    private func color(red: Int, green: Int, blue: Int) -> Emu48KMLColor {
        Emu48KMLColor(
            red: UInt8(truncatingIfNeeded: red),
            green: UInt8(truncatingIfNeeded: green),
            blue: UInt8(truncatingIfNeeded: blue)
        )
    }

    private static func currentWindowsLocaleID() -> UInt16 {
        let identifier = Locale.current.identifier.lowercased()
        let language = identifier.split(whereSeparator: { $0 == "_" || $0 == "-" }).first.map(String.init) ?? ""
        if identifier.contains("zh_hant") || identifier.contains("zh-hant") ||
            identifier.contains("zh_tw") || identifier.contains("zh-tw") {
            return 0x0404
        }
        if identifier.contains("zh_hans") || identifier.contains("zh-hans") ||
            identifier.contains("zh_cn") || identifier.contains("zh-cn") {
            return 0x0804
        }
        return [
            "ar": 0x0401, "cs": 0x0405, "da": 0x0406, "de": 0x0407,
            "el": 0x0408, "en": 0x0409, "es": 0x0C0A, "fi": 0x040B,
            "fr": 0x040C, "he": 0x040D, "hu": 0x040E, "it": 0x0410,
            "ja": 0x0411, "ko": 0x0412, "nl": 0x0413, "no": 0x0414,
            "pl": 0x0415, "pt": 0x0416, "ro": 0x0418, "ru": 0x0419,
            "sv": 0x041D, "tr": 0x041F, "uk": 0x0422, "zh": 0x0804
        ][language] ?? 0
    }
}

public final class Emu48KMLRuntime {
    public let skin: Emu48KMLSkin
    public var onButtonStateChange: ((Int, Bool) -> Void)?
    /// Passes KML Button ID, Out, In mask, and pressed state in order. Replaces the legacy matrix callback when set.
    public var onButtonMatrixChange: ((Int, Int, Int, Bool) -> Void)?
    public var onMatrixChange: ((Int, Int, Bool) -> Void)?
    public var onMenuItem: ((Int) -> Void)?
    public var onSystemItem: ((Int) -> Void)?
    public var peekMemory: ((UInt32) -> UInt8)?

    private var buttonStates: [Bool]
    private var activeMatrixButtons: Set<Int> = []
    private var virtualKeyMap = [Bool](repeating: false, count: 256)
    private var flags: UInt32 = 0
    private var clicking = false
    private var clickedButton = 0
    private var keyPressed = false
    private var lastKeyPressed = 0

    public init(skin: Emu48KMLSkin) {
        self.skin = skin
        buttonStates = [Bool](repeating: false, count: skin.buttons.count)
    }

    public func isButtonPressed(at index: Int) -> Bool {
        buttonStates.indices.contains(index) && buttonStates[index]
    }

    public func buttonIndex(at point: Emu48KMLPoint) -> Int? {
        skin.buttons.firstIndex { $0.frame.contains(point) }
    }

    public func mouseDown(at point: Emu48KMLPoint, leftButton: Bool = true) {
        guard let index = buttonIndex(at: point) else { return }
        let button = skin.buttons[index]
        if button.flags.contains(.noHold) {
            if leftButton {
                clicking = true
                clickedButton = index
                setButtonState(index, pressed: true)
            }
            return
        }
        if button.flags.contains(.virtual) {
            guard leftButton else { return }
            clicking = true
            clickedButton = index
        }
        keyPressed = true
        lastKeyPressed = index
        pressButton(index)
    }

    public func mouseUp(at point: Emu48KMLPoint) {
        if keyPressed {
            releaseAllButtons()
            return
        }
        if let index = buttonIndex(at: point), !clicking || clickedButton == index {
            releaseButton(index)
        }
        clicking = false
        clickedButton = 0
    }

    public func mouseMoved(
        to point: Emu48KMLPoint,
        leftButtonDown: Bool
    ) {
        guard leftButtonDown else { return }
        if keyPressed && !skin.buttons[lastKeyPressed].frame.contains(point) {
            releaseAllButtons()
        }
        guard clicking, skin.buttons.indices.contains(clickedButton) else { return }
        let button = skin.buttons[clickedButton]
        let inside = button.frame.contains(point)
        if button.flags.contains(.noHold) {
            if inside != buttonStates[clickedButton] {
                setButtonState(clickedButton, pressed: inside)
            }
        } else if button.flags.contains(.virtual), !inside {
            releaseButton(clickedButton)
            clicking = false
            clickedButton = 0
        }
    }

    public func runScancode(_ id: Int, pressed: Bool) {
        let index = id & 0xFF
        virtualKeyMap[index] = pressed
        if let actions = skin.scancodes[index] { run(actions) }
    }

    public func playKey(output: Int, input: Int, pressed: Bool) {
        guard let index = skin.buttons.lastIndex(where: {
            $0.output == output && $0.input == input
        }) else { return }
        if pressed { pressButton(index) } else { releaseButton(index) }
    }

    public func releaseAllButtons() {
        for index in buttonStates.indices where buttonStates[index] {
            releaseButton(index)
        }
        keyPressed = false
        clicking = false
        clickedButton = 0
    }

    /// Cancel the whole input cycle without running Scancode/OnUp or clearing script flags.
    /// Upstream NoHold only highlights on press, so cancellation must never complete a click.
    public func resetInput() {
        virtualKeyMap = [Bool](repeating: false, count: 256)
        keyPressed = false
        clicking = false
        clickedButton = 0
        lastKeyPressed = 0
        let matrixButtons = activeMatrixButtons
        activeMatrixButtons.removeAll()
        for index in buttonStates.indices {
            setButtonState(index, pressed: false)
            if matrixButtons.contains(index) {
                emitMatrixChange(index, pressed: false)
            }
        }
    }

    private func pressButton(_ index: Int) {
        guard buttonStates.indices.contains(index), !buttonStates[index] else { return }
        setButtonState(index, pressed: true)
        let button = skin.buttons[index]
        if button.input != 0 {
            activeMatrixButtons.insert(index)
            emitMatrixChange(index, pressed: true)
        } else {
            run(button.onDown)
        }
    }

    private func releaseButton(_ index: Int) {
        guard buttonStates.indices.contains(index), buttonStates[index] else { return }
        setButtonState(index, pressed: false)
        let button = skin.buttons[index]
        if button.input != 0 {
            activeMatrixButtons.remove(index)
            emitMatrixChange(index, pressed: false)
        } else {
            run(button.onUp)
        }
    }

    private func emitMatrixChange(_ index: Int, pressed: Bool) {
        let button = skin.buttons[index]
        if let onButtonMatrixChange {
            onButtonMatrixChange(button.id, button.output, button.input, pressed)
        } else {
            onMatrixChange?(button.output, button.input, pressed)
        }
    }

    private func setButtonState(_ index: Int, pressed: Bool) {
        guard buttonStates[index] != pressed else { return }
        buttonStates[index] = pressed
        onButtonStateChange?(index, pressed)
    }

    private func run(_ actions: [Emu48KMLAction]) {
        for action in actions {
            switch action {
            case .map(let scancode, let button):
                if virtualKeyMap[scancode & 0xFF] {
                    pressButtonByID(button)
                } else {
                    releaseButtonByID(button)
                }
            case .press(let button): pressButtonByID(button)
            case .release(let button): releaseButtonByID(button)
            case .menuItem(let id): onMenuItem?(id)
            case .systemItem(let id): onSystemItem?(id)
            case .setFlag(let id): flags |= UInt32(1) << UInt32(id & 0x1F)
            case .resetFlag(let id): flags &= ~(UInt32(1) << UInt32(id & 0x1F))
            case .toggleFlag(let id): flags ^= UInt32(1) << UInt32(id & 0x1F)
            case .ifPressed(let id, let thenActions, let elseActions):
                run(virtualKeyMap[id & 0xFF] ? thenActions : elseActions)
            case .ifFlag(let id, let thenActions, let elseActions):
                let isSet = flags & (UInt32(1) << UInt32(id & 0x1F)) != 0
                run(isSet ? thenActions : elseActions)
            case .ifMemory(let address, let mask, let value, let thenActions, let elseActions):
                let memory = peekMemory?(address) ?? 0
                run((memory & mask) == value ? thenActions : elseActions)
            }
        }
    }

    private func pressButtonByID(_ id: Int) {
        guard let index = skin.buttons.firstIndex(where: { $0.id == id }) else { return }
        pressButton(index)
    }

    private func releaseButtonByID(_ id: Int) {
        guard let index = skin.buttons.firstIndex(where: { $0.id == id }) else { return }
        releaseButton(index)
    }
}
