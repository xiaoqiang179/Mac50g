@testable import HP48EmuHost
import XCTest

final class BeeperWaveformSynthesizerTests: XCTestCase {
    func testTransitionsBecomeSquareWaveSamplesAtEmulatedCycleTiming() {
        var synthesizer = BeeperWaveformSynthesizer(
            sampleRate: 100,
            cyclesPerSecond: 1_000,
            amplitude: 0.25
        )

        XCTAssertEqual(
            synthesizer.render([
                BeeperTransition(cycle: 100, levelAfter: true),
                BeeperTransition(cycle: 200, levelAfter: false),
                BeeperTransition(cycle: 250, levelAfter: true)
            ]),
            [Float](repeating: -0.25, count: 10)
                + [Float](repeating: 0.25, count: 5)
        )
    }

    func testFractionalSamplesCarryAcrossTransitions() {
        var synthesizer = BeeperWaveformSynthesizer(
            sampleRate: 10,
            cyclesPerSecond: 100,
            amplitude: 0.5
        )

        XCTAssertEqual(
            synthesizer.render([
                BeeperTransition(cycle: 0, levelAfter: true),
                BeeperTransition(cycle: 5, levelAfter: false),
                BeeperTransition(cycle: 10, levelAfter: true)
            ]),
            [0.5]
        )
    }

    func testLongGapStartsANewAudioSegment() {
        var synthesizer = BeeperWaveformSynthesizer(
            sampleRate: 100,
            cyclesPerSecond: 1_000,
            maximumGap: 0.5
        )

        XCTAssertEqual(
            synthesizer.render([
                BeeperTransition(cycle: 0, levelAfter: false),
                BeeperTransition(cycle: 501, levelAfter: true),
                BeeperTransition(cycle: 601, levelAfter: false)
            ]),
            [Float](repeating: -0.18, count: 10)
        )
    }

    func testResetDiscardsThePreviousTimingBaseline() {
        var synthesizer = BeeperWaveformSynthesizer(
            sampleRate: 100,
            cyclesPerSecond: 1_000
        )
        _ = synthesizer.render([
            BeeperTransition(cycle: 0, levelAfter: false),
            BeeperTransition(cycle: 100, levelAfter: true)
        ])

        synthesizer.reset()

        XCTAssertTrue(
            synthesizer.render([
                BeeperTransition(cycle: 1_000, levelAfter: false)
            ]).isEmpty
        )
    }

    func testExplicitToneUsesRequestedFrequencyAndDuration() {
        let synthesizer = BeeperWaveformSynthesizer(
            sampleRate: 8_000,
            cyclesPerSecond: 1_000,
            amplitude: 0.25
        )

        let samples = synthesizer.renderTone(frequency: 1_000, duration: 0.002)

        XCTAssertEqual(samples.count, 16)
        XCTAssertEqual(
            samples,
            [0.25, 0.25, 0.25, 0.25, -0.25, -0.25, -0.25, -0.25]
                + [0.25, 0.25, 0.25, 0.25, -0.25, -0.25, -0.25, -0.25]
        )
    }
}
