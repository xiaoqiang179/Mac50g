import CoreGraphics
import Foundation
import ImageIO
import UniformTypeIdentifiers

package enum HP82240PaperDocumentEncoderError: Error, Equatable {
    case imageCreationFailed
    case destinationCreationFailed
    case destinationFinalizationFailed
    case invalidPageLayout
}

package enum HP82240PaperDocumentEncoder {
    package static func makePNGData(
        paper: HP82240PaperModel
    ) throws -> Data {
        let raster = try HP82240PaperRenderer.makeRaster(paper: paper)
        let image = try makeImage(
            width: raster.width,
            height: raster.height,
            bytesPerRow: raster.bytesPerRow,
            pixels: raster.grayscalePixels
        )
        let data = NSMutableData()
        guard let destination = CGImageDestinationCreateWithData(
            data,
            UTType.png.identifier as CFString,
            1,
            nil
        ) else {
            throw HP82240PaperDocumentEncoderError.destinationCreationFailed
        }
        CGImageDestinationAddImage(destination, image, nil)
        guard CGImageDestinationFinalize(destination) else {
            throw HP82240PaperDocumentEncoderError.destinationFinalizationFailed
        }
        return data as Data
    }

    package static func makePDFData(
        paper: HP82240PaperModel,
        pageSize: CGSize = CGSize(width: 612, height: 792),
        pageMargin: CGFloat = 36,
        scale: CGFloat = 2
    ) throws -> Data {
        guard pageSize.width > pageMargin * 2,
              pageSize.height > pageMargin * 2,
              pageMargin >= 0,
              scale > 0 else {
            throw HP82240PaperDocumentEncoderError.invalidPageLayout
        }
        let raster = try HP82240PaperRenderer.makeRaster(paper: paper)
        let printableWidth = pageSize.width - pageMargin * 2
        let printableHeight = pageSize.height - pageMargin * 2
        let effectiveScale = min(
            scale,
            printableWidth / CGFloat(raster.width)
        )
        let rowsPerPage = Int(floor(printableHeight / effectiveScale))
        guard effectiveScale > 0, rowsPerPage > 0 else {
            throw HP82240PaperDocumentEncoderError.invalidPageLayout
        }

        let data = NSMutableData()
        guard let consumer = CGDataConsumer(data: data as CFMutableData) else {
            throw HP82240PaperDocumentEncoderError.destinationCreationFailed
        }
        var mediaBox = CGRect(origin: .zero, size: pageSize)
        guard let context = CGContext(
            consumer: consumer,
            mediaBox: &mediaBox,
            nil
        ) else {
            throw HP82240PaperDocumentEncoderError.destinationCreationFailed
        }

        var startRow = 0
        while startRow < raster.height {
            let rowCount = min(rowsPerPage, raster.height - startRow)
            let startOffset = startRow * raster.bytesPerRow
            let endOffset = startOffset + rowCount * raster.bytesPerRow
            let pagePixels = raster.grayscalePixels.subdata(
                in: startOffset..<endOffset
            )
            let image = try makeImage(
                width: raster.width,
                height: rowCount,
                bytesPerRow: raster.bytesPerRow,
                pixels: pagePixels
            )
            let drawWidth = CGFloat(raster.width) * effectiveScale
            let drawHeight = CGFloat(rowCount) * effectiveScale
            let drawX = (pageSize.width - drawWidth) / 2
            let drawY = pageSize.height - pageMargin - drawHeight

            context.beginPDFPage(nil)
            context.saveGState()
            context.interpolationQuality = .none
            context.translateBy(x: drawX, y: drawY + drawHeight)
            context.scaleBy(x: effectiveScale, y: -effectiveScale)
            context.draw(
                image,
                in: CGRect(
                    x: 0,
                    y: 0,
                    width: raster.width,
                    height: rowCount
                )
            )
            context.restoreGState()
            context.endPDFPage()
            startRow += rowCount
        }
        context.closePDF()
        return data as Data
    }

    package static func makeImage(
        width: Int,
        height: Int,
        bytesPerRow: Int,
        pixels: Data
    ) throws -> CGImage {
        guard width > 0,
              height > 0,
              bytesPerRow >= width,
              pixels.count == bytesPerRow * height,
              let provider = CGDataProvider(data: pixels as CFData),
              let image = CGImage(
                  width: width,
                  height: height,
                  bitsPerComponent: 8,
                  bitsPerPixel: 8,
                  bytesPerRow: bytesPerRow,
                  space: CGColorSpaceCreateDeviceGray(),
                  bitmapInfo: CGBitmapInfo(
                      rawValue: CGImageAlphaInfo.none.rawValue
                  ),
                  provider: provider,
                  decode: nil,
                  shouldInterpolate: false,
                  intent: .defaultIntent
              ) else {
            throw HP82240PaperDocumentEncoderError.imageCreationFailed
        }
        return image
    }
}
