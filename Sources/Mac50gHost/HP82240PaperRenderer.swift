import Foundation

package struct HP82240PaperRaster: Sendable, Equatable {
    package let width: Int
    package let height: Int
    package let bytesPerRow: Int
    package let grayscalePixels: Data
}

package enum HP82240PaperRendererError: Error, Equatable {
    case invalidMargin
    case dimensionsOverflow
}

package enum HP82240PaperRenderer {
    package static let paperWidth = 166
    package static let pixelsPerLine = 8
    package static let defaultMargin = 8

    package static func makeRaster(
        paper: HP82240PaperModel,
        margin: Int = defaultMargin
    ) throws -> HP82240PaperRaster {
        guard margin >= 0 else {
            throw HP82240PaperRendererError.invalidMargin
        }
        let (doubleMargin, marginOverflow) = margin.multipliedReportingOverflow(by: 2)
        let lineCount = Int(paper.lineCount)
        let (printedHeight, printedHeightOverflow) =
            max(lineCount, 1).multipliedReportingOverflow(by: pixelsPerLine)
        let (width, widthOverflow) =
            paperWidth.addingReportingOverflow(doubleMargin)
        let (height, heightOverflow) =
            printedHeight.addingReportingOverflow(doubleMargin)
        guard !marginOverflow,
              !printedHeightOverflow,
              !widthOverflow,
              !heightOverflow else {
            throw HP82240PaperRendererError.dimensionsOverflow
        }
        let (pixelCount, pixelCountOverflow) =
            width.multipliedReportingOverflow(by: height)
        guard !pixelCountOverflow else {
            throw HP82240PaperRendererError.dimensionsOverflow
        }

        var pixels = Data(repeating: 0xFF, count: pixelCount)
        pixels.withUnsafeMutableBytes { rawBuffer in
            let destination = rawBuffer.bindMemory(to: UInt8.self)
            for line in 0..<lineCount {
                let sourceLine = line * paperWidth
                let destinationLine = margin + line * pixelsPerLine
                for column in 0..<paperWidth {
                    let bits = paper.columns[sourceLine + column]
                    guard bits != 0 else { continue }
                    for bit in 0..<pixelsPerLine
                    where bits & (UInt8(1) << UInt8(bit)) != 0 {
                        let y = destinationLine + bit
                        destination[y * width + margin + column] = 0
                    }
                }
            }
        }

        return HP82240PaperRaster(
            width: width,
            height: height,
            bytesPerRow: width,
            grayscalePixels: pixels
        )
    }
}
