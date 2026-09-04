import Foundation

public enum LCDFrameDumpFormat: Sendable {
    case text
    case portableBitmap

    public init(pathExtension: String) throws {
        switch pathExtension.lowercased() {
        case "txt": self = .text
        case "pbm": self = .portableBitmap
        default: throw LCDFrameDumpError.unsupportedExtension(pathExtension)
        }
    }
}

public enum LCDFrameDump {
    public static func encode(
        pixels: [UInt8],
        width: Int,
        height: Int,
        contrast: UInt8,
        displayOn: Bool,
        annunciators: UInt8,
        publicationSequence: UInt64,
        format: LCDFrameDumpFormat
    ) throws -> Data {
        guard width > 0, height > 0,
              pixels.count == width * height else {
            throw LCDFrameDumpError.invalidDimensions(
                width: width,
                height: height,
                pixelCount: pixels.count
            )
        }
        guard pixels.allSatisfy({ $0 <= 1 }) else {
            throw LCDFrameDumpError.invalidPixelValue
        }

        let body: String
        switch format {
        case .text:
            body = text(
                pixels: pixels,
                width: width,
                height: height,
                contrast: contrast,
                displayOn: displayOn,
                annunciators: annunciators,
                publicationSequence: publicationSequence
            )
        case .portableBitmap:
            body = portableBitmap(
                pixels: pixels,
                width: width,
                height: height,
                contrast: contrast,
                displayOn: displayOn,
                annunciators: annunciators,
                publicationSequence: publicationSequence
            )
        }
        return Data(body.utf8)
    }

    /// Renders only the pixel grid as an ASCII text bitmap (`#` for on, `.` for
    /// off), without the metadata header used by `.text`. Intended for text-only
    /// consumers (e.g. a non-multimodal AI model) that need a side-effect-free
    /// textual image of the LCD frame.
    public static func textBitmap(
        pixels: [UInt8],
        width: Int,
        height: Int
    ) throws -> String {
        guard width > 0, height > 0,
              pixels.count == width * height else {
            throw LCDFrameDumpError.invalidDimensions(
                width: width,
                height: height,
                pixelCount: pixels.count
            )
        }
        guard pixels.allSatisfy({ $0 <= 1 }) else {
            throw LCDFrameDumpError.invalidPixelValue
        }

        var lines: [String] = []
        lines.reserveCapacity(height)
        appendRows(
            pixels: pixels,
            width: width,
            height: height,
            separator: "",
            off: ".",
            on: "#",
            to: &lines
        )
        return lines.joined(separator: "\n") + "\n"
    }

    private static func text(
        pixels: [UInt8],
        width: Int,
        height: Int,
        contrast: UInt8,
        displayOn: Bool,
        annunciators: UInt8,
        publicationSequence: UInt64
    ) -> String {
        var lines = [
            "MAC50G-LCD-DUMP 1",
            "width=\(width)",
            "height=\(height)",
            "contrast=\(contrast)",
            "display-on=\(displayOn ? 1 : 0)",
            String(format: "annunciators=0x%02X", annunciators),
            "publication-sequence=\(publicationSequence)",
            "pixel-encoding=0:off,1:on"
        ]
        lines.reserveCapacity(height + 8)
        appendRows(
            pixels: pixels,
            width: width,
            height: height,
            separator: "",
            off: ".",
            on: "#",
            to: &lines
        )
        return lines.joined(separator: "\n") + "\n"
    }

    private static func portableBitmap(
        pixels: [UInt8],
        width: Int,
        height: Int,
        contrast: UInt8,
        displayOn: Bool,
        annunciators: UInt8,
        publicationSequence: UInt64
    ) -> String {
        var lines = [
            "P1",
            String(
                format: "# Mac50g LCD contrast=%u displayOn=%u annunciators=0x%02X sequence=%llu",
                contrast,
                displayOn ? 1 : 0,
                annunciators,
                publicationSequence
            ),
            "\(width) \(height)"
        ]
        lines.reserveCapacity(height + 3)
        appendRows(
            pixels: pixels,
            width: width,
            height: height,
            separator: " ",
            off: "0",
            on: "1",
            to: &lines
        )
        return lines.joined(separator: "\n") + "\n"
    }

    private static func appendRows(
        pixels: [UInt8],
        width: Int,
        height: Int,
        separator: String,
        off: String,
        on: String,
        to lines: inout [String]
    ) {
        for row in 0..<height {
            let start = row * width
            let values = pixels[start..<(start + width)].map {
                $0 == 0 ? off : on
            }
            lines.append(values.joined(separator: separator))
        }
    }
}

public enum LCDFrameDumpError: LocalizedError, Equatable {
    case invalidDimensions(width: Int, height: Int, pixelCount: Int)
    case invalidPixelValue
    case unsupportedExtension(String)

    public var errorDescription: String? {
        switch self {
        case .invalidDimensions(let width, let height, let pixelCount):
            return "LCD dimensions \(width)x\(height) do not match \(pixelCount) pixels."
        case .invalidPixelValue:
            return "LCD pixels must use 0 for off and 1 for on."
        case .unsupportedExtension(let pathExtension):
            return "Unsupported LCD dump extension '.\(pathExtension)'; use .txt or .pbm."
        }
    }
}
