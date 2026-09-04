import CoreGraphics
import Foundation
import Vision

/// 一次 OCR 识别的结果：按阅读顺序拼接的文本与平均置信度。
public struct LCDTextRecognitionResult: Equatable, Sendable {
    public let text: String
    public let averageConfidence: Float

    public init(text: String, averageConfidence: Float) {
        self.text = text
        self.averageConfidence = averageConfidence
    }
}

/// 使用 macOS Vision（`VNRecognizeTextRequest`）识别 LCD 帧缓冲中的文字。
/// 先把点阵帧缓冲放大为黑字白底的灰度图，再交给 Vision；纯函数、无副作用。
public enum LCDTextRecognizer {
    public static func recognize(
        pixels: [UInt8],
        width: Int,
        height: Int,
        scale: Int = 6
    ) throws -> LCDTextRecognitionResult {
        let image = try LCDImageRenderer.makeImage(
            pixels: pixels,
            width: width,
            height: height,
            scale: scale
        )

        let request = VNRecognizeTextRequest()
        request.recognitionLevel = .accurate
        request.usesLanguageCorrection = false
        request.recognitionLanguages = ["en-US"]

        let handler = VNImageRequestHandler(cgImage: image, options: [:])
        try handler.perform([request])

        // Vision 的 boundingBox 以左下角为原点：先按行（上→下）、再按列（左→右）
        // 排成阅读顺序，避免多行文本乱序。
        let observations = (request.results ?? []).sorted { lhs, rhs in
            if abs(lhs.boundingBox.midY - rhs.boundingBox.midY) > 0.01 {
                return lhs.boundingBox.midY > rhs.boundingBox.midY
            }
            return lhs.boundingBox.minX < rhs.boundingBox.minX
        }

        var lines: [String] = []
        var confidenceSum: Float = 0
        var confidenceCount = 0
        for observation in observations {
            guard let candidate = observation.topCandidates(1).first else {
                continue
            }
            lines.append(candidate.string)
            confidenceSum += candidate.confidence
            confidenceCount += 1
        }
        let averageConfidence = confidenceCount > 0
            ? confidenceSum / Float(confidenceCount)
            : 0
        return LCDTextRecognitionResult(
            text: lines.joined(separator: "\n"),
            averageConfidence: averageConfidence
        )
    }
}
