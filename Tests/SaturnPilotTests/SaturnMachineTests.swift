import Foundation
import Mac50gHost
import XCTest

final class SaturnMachineTests: XCTestCase {
    func testRejectsInvalidImagesBeforeCreatingASession() {
        for data in [Data(), Data(repeating: 0, count: 2 << 20)] {
            XCTAssertThrowsError(try SaturnMachine(rom: data)) {
                XCTAssertEqual($0 as? SaturnMachine.Failure, .incompatibleROM)
            }
        }
    }

    private func image() throws -> Data {
        guard let path = ProcessInfo.processInfo.environment["HP50G_ROM"] else {
            throw XCTSkip("Set HP50G_ROM to the packed HP 50g emulator ROM 2.15.")
        }
        return try Data(contentsOf: URL(fileURLWithPath: path))
    }

    func testColdROMThroughAdditionAndOnWake() throws {
        let machine = try SaturnMachine(rom: image())
        var tones: [UInt32] = []
        machine.onTone = { frequency, _ in tones.append(frequency) }

        func advance(_ cycles: UInt64, toSleep: Bool = false) throws {
            let deadline = machine.deviceCycles + cycles
            while machine.deviceCycles < deadline && (!toSleep || !machine.sleeping) {
                try machine.advance(to: deadline)
            }
            if toSleep { XCTAssertTrue(machine.sleeping) }
        }

        func check(_ name: String, _ digest: String) throws {
            let frame = try machine.frame()
            XCTAssertTrue(frame.sleeping && frame.powered && frame.released, name)
            XCTAssertEqual(frame, try machine.frame(), "Inspection changed \(name)")
            XCTAssertEqual(MachineStateStore.hexDigest(of: Data(frame.pixels)), digest, name)
            if let directory = ProcessInfo.processInfo.environment["MAC50G_PILOT_DUMPS"] {
                let url = URL(fileURLWithPath: directory).appendingPathComponent("SaturnCore-\(name).raw")
                try Data(frame.pixels).write(to: url, options: .atomic)
            }
        }

        try advance(3_000_000, toSleep: true)
        for _ in 0..<2 {
            let frozen = machine.cpuCycles
            try advance(749660)
            XCTAssertTrue(machine.sleeping)
            try advance(1)
            XCTAssertFalse(machine.sleeping)
            XCTAssertEqual(machine.cpuCycles, frozen)
            try advance(1_000_000, toSleep: true)
        }
        // Raw LCDs independently checked on Mac50g eb160b6 and SaturnCore 4c2077c.
        try check("recovery", "3463680fa0973d455f390f15eb77aabffef1f820ce5f51cb7c72fc5af8a45d69")
        for (index, key) in [
            HP50gKey.soft6, .soft6, .mode, .negate, .soft6, .alpha, .soft4, .alpha, .soft5, .alpha, .soft3,
            .enter, .four, .enter, .three, .add
        ].enumerated() {
            try advance(1)
            let contact = try XCTUnwrap(KeyboardMatrixKey.targets(for: key).first)
            try machine.set(contact, pressed: true)
            try advance(1)
            try advance(80000)
            try machine.set(contact, pressed: false)
            try advance(10_000_000, toSleep: true)
            XCTAssertTrue(try machine.frame().released, key.rawValue)
            if index == 1 {
                try check("home", "e88c12b28d798560fed4acbda262782c723d3397e4cae0dfc4ebc98ccdcdcb7d")
            }
        }
        try check("seven", "bb644da0afd4e4c143ffb7521d221a8840b47b7197f7d43f4dc3707c2fd63de9")
        // The Q 2.15 stack at idle contains a pointer and a null terminator.
        func word(_ address: UInt32) throws -> UInt32 {
            try machine.read(at: address, count: 5).reversed().reduce(0) { $0 * 16 + UInt32($1) }
        }
        let top = try word(0x806F8)
        XCTAssertEqual(try word(0x806FD), top + 10)
        XCTAssertEqual(try word(top + 5), 0)
        let object = try word(top)
        XCTAssertEqual(try word(object), 0x02614)
        XCTAssertEqual(try word(object + 5), 7)
        XCTAssertEqual(try machine.read(at: object + 10, count: 2), [7, 0])
        XCTAssertEqual(machine.cpuCycles, 20_046_107)
        XCTAssertEqual(tones, [1271, 1400])

        let on = try XCTUnwrap(KeyboardMatrixKey.targets(for: .on).first)
        try machine.set(on, pressed: true)
        let before = machine.deviceCycles
        try machine.advance(to: before + 1)
        XCTAssertEqual(machine.deviceCycles, before)
        XCTAssertFalse(machine.sleeping)
        try machine.set(on, pressed: false)
    }

    func testMachineLifetimeAndContactIsolation() throws {
        let rom = try image()
        var first: SaturnMachine? = try SaturnMachine(rom: rom)
        weak var previous: SaturnMachine?
        previous = first
        let second = try SaturnMachine(rom: rom)
        let cold = try second.frame()
        for key in HP50gKey.allCases {
            let binding = try XCTUnwrap(KeyboardMatrixKey.targets(for: key).first)
            try first?.set(binding, pressed: true)
            XCTAssertEqual(try first?.frame().released, false, key.rawValue)
            try first?.set(binding, pressed: false)
            XCTAssertEqual(try first?.frame().released, true, key.rawValue)
        }
        first = nil
        XCTAssertNil(previous)
        XCTAssertEqual(try second.frame(), cold)
        XCTAssertThrowsError(try second.read(at: 0x100000, count: 1))
        XCTAssertThrowsError(try second.read(at: 0, count: 0))
    }
}
