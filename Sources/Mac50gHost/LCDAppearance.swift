import Foundation

/// Platform-independent HP 50g LCD appearance values shared by AppKit views and unit tests.
public struct LCDAppearance: Equatable, Sendable {

    /// Normalized RGB components (0–1).
    public struct RGB: Equatable, Sendable {
        public var red: Float
        public var green: Float
        public var blue: Float

        public init(red: Float, green: Float, blue: Float) {
            self.red = red
            self.green = green
            self.blue = blue
        }
    }

    /// Off pixels and the screen background.
    public var background: RGB
    /// Color of lit pixels.
    public var foreground: RGB
    /// Gap around each lit pixel as a fraction of the pixel block (0–0.5).
    public var gapFraction: Float
    /// Peak intensity of the white glass reflection overlay (0–1).
    public var highlightAlpha: Float

    public init(
        background: RGB,
        foreground: RGB,
        gapFraction: Float,
        highlightAlpha: Float
    ) {
        self.background = background
        self.foreground = foreground
        self.gapFraction = gapFraction
        self.highlightAlpha = highlightAlpha
    }

    /// Approximate the HP 50g’s gray-green STN LCD with a muted dark background,
    /// near-black green pixels, narrow gaps, and a subtle glass reflection.
    public static let hp50g = LCDAppearance(
        background: RGB(red: 0.62, green: 0.67, blue: 0.54),
        foreground: RGB(red: 0.02, green: 0.05, blue: 0.03),
        gapFraction: 0.04,
        highlightAlpha: 0.04
    )
}

/// Geometry of the active LCD area and outer bezel.
public struct LCDBezelGeometry: Equatable, Sendable {
    public var pixelWidth: Int
    public var pixelHeight: Int
    /// Distance from the black bezel to the green LCD glass.
    public var bezelInset: Float
    /// Distance from the inner edge of the green glass to the 131×80 pixel content.
    public var screenContentInset: Float

    public init(
        pixelWidth: Int,
        pixelHeight: Int,
        bezelInset: Float,
        screenContentInset: Float
    ) {
        precondition(
            pixelWidth > 0 && pixelHeight > 0
                && bezelInset >= 0 && screenContentInset >= 0
        )
        self.pixelWidth = pixelWidth
        self.pixelHeight = pixelHeight
        self.bezelInset = bezelInset
        self.screenContentInset = screenContentInset
    }

    /// Active display height-to-width ratio, also used as the outer frame’s height constraint multiplier.
    public var outerHeightMultiplier: Float {
        Float(pixelHeight) / Float(pixelWidth)
    }

    /// Compensate for equal insets on all sides so the remaining area retains the native pixel aspect ratio.
    public var outerHeightConstant: Float {
        2 * (bezelInset + screenContentInset) * (1 - outerHeightMultiplier)
    }

    public static let hp50g = LCDBezelGeometry(
        pixelWidth: 131,
        pixelHeight: 80,
        bezelInset: 12,
        screenContentInset: 8
    )
}

/// Pure function for glass reflection intensity.
public enum LCDGlassHighlight {
    /// Returns a highlight intensity of 0–1 at normalized coordinates (u, v) ∈ [0,1]×[0,1].
    ///
    /// A parabolic band along the upper-left to lower-right diagonal peaks about 22% from the top left
    /// and fades to 0 at both ends. Arithmetic alone keeps it reproducible without trig or exponentials.
    public static func intensity(u: Float, v: Float) -> Float {
        let diagonal = u * 0.55 + v * 0.45
        let center: Float = 0.22
        let halfWidth: Float = 0.30
        let distance = abs(diagonal - center) / halfWidth
        guard distance < 1 else { return 0 }
        let falloff = 1 - distance
        return falloff * falloff
    }
}
