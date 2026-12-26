import CoreGraphics
import Foundation
import Vision

/// OCR text in reading order and mean recognition confidence.
public struct LCDTextRecognitionResult: Equatable, Sendable {
    public let text: String
    public let averageConfidence: Float

    public init(text: String, averageConfidence: Float) {
        self.text = text
        self.averageConfidence = averageConfidence
    }
}

/// Recognize LCD text with macOS Vision (`VNRecognizeTextRequest`).
/// Enlarge the dot matrix into black-on-white grayscale before observation, without changing the frame.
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

        // Vision’s boundingBox starts at the bottom left. Sort rows top to bottom and then columns
        // left to right to preserve reading order across multiple lines.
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
