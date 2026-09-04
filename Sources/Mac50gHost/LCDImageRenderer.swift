import CoreGraphics
import Foundation
import ImageIO
import UniformTypeIdentifiers

/// 把 0/1 LCD 帧缓冲（1 = 墨色像素）渲染为可被多模态模型或 OCR 消费的灰度位图。
/// 输出使用最近邻放大与黑字白底，避免插值把点阵小字糊掉；纯函数、无副作用。
public enum LCDImageRendererError: Error, Equatable {
    case invalidDimensions
    case invalidPixelValue
    case imageCreationFailed
    case destinationCreationFailed
    case destinationFinalizationFailed
}

public enum LCDImageRenderer {
    /// 生成放大后的灰度 `CGImage`（1 → 黑 0，0 → 白 255）。
    public static func makeImage(
        pixels: [UInt8],
        width: Int,
        height: Int,
        scale: Int = 6
    ) throws -> CGImage {
        try validate(pixels: pixels, width: width, height: height, scale: scale)

        let scaledWidth = width * scale
        let scaledHeight = height * scale
        var grayscale = [UInt8](repeating: 255, count: scaledWidth * scaledHeight)
        for row in 0..<height {
            let sourceRowStart = row * width
            for column in 0..<width {
                let value: UInt8 = pixels[sourceRowStart + column] == 0 ? 255 : 0
                let rowStart = row * scale
                let columnStart = column * scale
                for dy in 0..<scale {
                    let targetRow = (rowStart + dy) * scaledWidth
                    for dx in 0..<scale {
                        grayscale[targetRow + columnStart + dx] = value
                    }
                }
            }
        }
        return try makeGrayscaleImage(
            width: scaledWidth,
            height: scaledHeight,
            bytesPerRow: scaledWidth,
            pixels: Data(grayscale)
        )
    }

    /// 生成放大后的 PNG 数据。
    public static func pngData(
        pixels: [UInt8],
        width: Int,
        height: Int,
        scale: Int = 6
    ) throws -> Data {
        let image = try makeImage(
            pixels: pixels,
            width: width,
            height: height,
            scale: scale
        )
        let data = NSMutableData()
        guard let destination = CGImageDestinationCreateWithData(
            data,
            UTType.png.identifier as CFString,
            1,
            nil
        ) else {
            throw LCDImageRendererError.destinationCreationFailed
        }
        CGImageDestinationAddImage(destination, image, nil)
        guard CGImageDestinationFinalize(destination) else {
            throw LCDImageRendererError.destinationFinalizationFailed
        }
        return data as Data
    }

    private static func validate(
        pixels: [UInt8],
        width: Int,
        height: Int,
        scale: Int
    ) throws {
        guard width > 0, height > 0, scale > 0,
              pixels.count == width * height else {
            throw LCDImageRendererError.invalidDimensions
        }
        guard pixels.allSatisfy({ $0 <= 1 }) else {
            throw LCDImageRendererError.invalidPixelValue
        }
    }

    private static func makeGrayscaleImage(
        width: Int,
        height: Int,
        bytesPerRow: Int,
        pixels: Data
    ) throws -> CGImage {
        guard bytesPerRow >= width,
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
            throw LCDImageRendererError.imageCreationFailed
        }
        return image
    }
}
