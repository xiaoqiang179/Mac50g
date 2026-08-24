import XCTest
@testable import Mac50gHost

final class LCDAppearanceTests: XCTestCase {
    func testHP50gComponentsAreNormalized() {
        let palette = LCDAppearance.hp50g
        let components = [
            palette.background.red, palette.background.green, palette.background.blue,
            palette.foreground.red, palette.foreground.green, palette.foreground.blue
        ]
        for component in components {
            XCTAssertGreaterThanOrEqual(component, 0)
            XCTAssertLessThanOrEqual(component, 1)
        }
    }

    func testBackgroundIsBrighterThanForeground() {
        let palette = LCDAppearance.hp50g
        XCTAssertGreaterThan(luminance(palette.background), luminance(palette.foreground))
    }

    func testLitPixelsRemainNearBlackAfterPaletteTuning() {
        XCTAssertLessThan(luminance(LCDAppearance.hp50g.foreground), 0.05)
    }

    func testPaletteKeepsStrongPixelContrast() {
        let palette = LCDAppearance.hp50g
        XCTAssertGreaterThan(
            luminance(palette.background) - luminance(palette.foreground),
            0.5
        )
    }

    func testGapFractionKeepsPixelsNearlyFullCell() {
        XCTAssertGreaterThan(LCDAppearance.hp50g.gapFraction, 0)
        XCTAssertLessThanOrEqual(LCDAppearance.hp50g.gapFraction, 0.05)
    }

    func testHighlightAlphaIsInRange() {
        XCTAssertGreaterThanOrEqual(LCDAppearance.hp50g.highlightAlpha, 0)
        XCTAssertLessThanOrEqual(LCDAppearance.hp50g.highlightAlpha, 1)
    }

    func testHP50gSeparatesBezelAndScreenContentInsets() {
        let geometry = LCDBezelGeometry.hp50g
        XCTAssertEqual(geometry.bezelInset, 12)
        XCTAssertEqual(geometry.screenContentInset, 8)
    }

    func testBezelConstraintPreservesLCDContentAspectRatio() {
        let geometry = LCDBezelGeometry.hp50g
        let outerWidth: Float = 1_098
        let outerHeight = outerWidth * geometry.outerHeightMultiplier
            + geometry.outerHeightConstant
        let totalInset = geometry.bezelInset + geometry.screenContentInset
        let contentWidth = outerWidth - 2 * totalInset
        let contentHeight = outerHeight - 2 * totalInset

        XCTAssertEqual(
            contentWidth / contentHeight,
            Float(geometry.pixelWidth) / Float(geometry.pixelHeight),
            accuracy: 0.0001
        )
    }

    func testHighlightIntensityIsBounded() {
        for i in 0...20 {
            for j in 0...20 {
                let u = Float(i) / 20
                let v = Float(j) / 20
                let intensity = LCDGlassHighlight.intensity(u: u, v: v)
                XCTAssertGreaterThanOrEqual(intensity, 0)
                XCTAssertLessThanOrEqual(intensity, 1)
            }
        }
    }

    func testHighlightPeaksAtDiagonalCenter() {
        // diagonal = u*0.55 + v*0.45；v=0 时峰值位于 u=0.22/0.55=0.4。
        let peak = LCDGlassHighlight.intensity(u: 0.4, v: 0)
        XCTAssertEqual(peak, 1, accuracy: 0.001)

        // 远离峰值的右下角衰减到 0。
        XCTAssertEqual(LCDGlassHighlight.intensity(u: 1, v: 1), 0, accuracy: 0.0001)
    }

    func testHighlightRisesThenFallsAlongU() {
        let v: Float = 0
        var previous = LCDGlassHighlight.intensity(u: 0, v: v)
        // 从 u=0 到峰值 u=0.4 单调上升。
        for i in 1...4 {
            let u = Float(i) / 10
            let intensity = LCDGlassHighlight.intensity(u: u, v: v)
            XCTAssertGreaterThanOrEqual(intensity, previous)
            previous = intensity
        }
        // 从峰值 u=0.4 到 u=1 单调下降。
        for i in 5...10 {
            let u = Float(i) / 10
            let intensity = LCDGlassHighlight.intensity(u: u, v: v)
            XCTAssertLessThanOrEqual(intensity, previous)
            previous = intensity
        }
    }

    private func luminance(_ color: LCDAppearance.RGB) -> Float {
        (color.red + color.green + color.blue) / 3
    }
}
