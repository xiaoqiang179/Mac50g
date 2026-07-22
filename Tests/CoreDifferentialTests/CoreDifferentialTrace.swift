import Foundation

struct CoreDifferentialTrace: Codable, Equatable {
    static let currentSchemaVersion = 1

    let schemaVersion: Int
    var scenario: String
    var steps: [Step]

    private enum CodingKeys: String, CodingKey {
        case schemaVersion, scenario, steps
    }

    init(scenario: String, steps: [Step]) {
        schemaVersion = Self.currentSchemaVersion
        self.scenario = scenario
        self.steps = steps
    }

    init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        let version = try container.decode(Int.self, forKey: .schemaVersion)
        guard version == Self.currentSchemaVersion else {
            throw DecodingError.dataCorruptedError(
                forKey: .schemaVersion,
                in: container,
                debugDescription: "unsupported differential trace schema \(version)"
            )
        }
        schemaVersion = version
        scenario = try container.decode(String.self, forKey: .scenario)
        steps = try container.decode([Step].self, forKey: .steps)
    }

    struct Step: Codable, Equatable {
        var index: Int
        var instructionWindow: [UInt8]
        var frozenComparatorInstructionNibbleCount: UInt8
        var legacy: Observation
        var frozenComparator: Observation
    }

    struct Observation: Codable, Equatable {
        var programCounter: UInt32
        var opcodePrefix: UInt8
        var nextProgramCounter: UInt32
        var cycleDelta: UInt64
        var cycles: UInt64
        var dataPointer0: UInt32
        var dataPointer1: UInt32
        var nibblePointer: UInt8
        var carry: Bool
        var decimalMode: Bool
        var returnStackPointer: UInt32
        var returnStack: [UInt32]
        var registerA: [UInt8]
        var registerB: [UInt8]
        var registerC: [UInt8]
        var registerD: [UInt8]
        var registerR0: [UInt8]
        var registerR1: [UInt8]
        var registerR2: [UInt8]
        var registerR3: [UInt8]
        var registerR4: [UInt8]
        var hardwareStatus: UInt8
        var shutdown: Bool
        var ioBase: UInt32
        var ioConfigured: Bool
        var port0BasePage: UInt8
        var port0SizeMask: UInt8
        var port0EndPage: UInt8
        var port0AddressConfigured: Bool
        var port0SizeConfigured: Bool

        func differingFields(from other: Self) -> [String] {
            var fields: [String] = []
            func compare<T: Equatable>(_ field: String, _ lhs: T, _ rhs: T) {
                if lhs != rhs { fields.append(field) }
            }

            compare("programCounter", programCounter, other.programCounter)
            compare("opcodePrefix", opcodePrefix, other.opcodePrefix)
            compare("nextProgramCounter", nextProgramCounter, other.nextProgramCounter)
            compare("cycleDelta", cycleDelta, other.cycleDelta)
            compare("cycles", cycles, other.cycles)
            compare("dataPointer0", dataPointer0, other.dataPointer0)
            compare("dataPointer1", dataPointer1, other.dataPointer1)
            compare("nibblePointer", nibblePointer, other.nibblePointer)
            compare("carry", carry, other.carry)
            compare("decimalMode", decimalMode, other.decimalMode)
            compare("returnStackPointer", returnStackPointer, other.returnStackPointer)
            compare("returnStack", returnStack, other.returnStack)
            compare("registerA", registerA, other.registerA)
            compare("registerB", registerB, other.registerB)
            compare("registerC", registerC, other.registerC)
            compare("registerD", registerD, other.registerD)
            compare("registerR0", registerR0, other.registerR0)
            compare("registerR1", registerR1, other.registerR1)
            compare("registerR2", registerR2, other.registerR2)
            compare("registerR3", registerR3, other.registerR3)
            compare("registerR4", registerR4, other.registerR4)
            compare("hardwareStatus", hardwareStatus, other.hardwareStatus)
            compare("shutdown", shutdown, other.shutdown)
            compare("ioBase", ioBase, other.ioBase)
            compare("ioConfigured", ioConfigured, other.ioConfigured)
            compare("port0BasePage", port0BasePage, other.port0BasePage)
            compare("port0SizeMask", port0SizeMask, other.port0SizeMask)
            compare("port0EndPage", port0EndPage, other.port0EndPage)
            compare(
                "port0AddressConfigured",
                port0AddressConfigured,
                other.port0AddressConfigured
            )
            compare(
                "port0SizeConfigured",
                port0SizeConfigured,
                other.port0SizeConfigured
            )
            return fields
        }
    }

    struct Mismatch: Equatable, CustomStringConvertible {
        var stepIndex: Int
        var fields: [String]

        var description: String {
            "step \(stepIndex): \(fields.joined(separator: ", "))"
        }
    }

    var firstMismatch: Mismatch? {
        for step in steps.sorted(by: { $0.index < $1.index }) {
            let fields = step.legacy.differingFields(from: step.frozenComparator)
            if !fields.isEmpty {
                return Mismatch(stepIndex: step.index, fields: fields)
            }
        }
        return nil
    }

    func canonicalJSON() throws -> String {
        let encoder = JSONEncoder()
        encoder.outputFormatting = [.sortedKeys, .withoutEscapingSlashes]
        let data = try encoder.encode(self)
        return String(decoding: data, as: UTF8.self) + "\n"
    }

    func failureReport() -> String {
        guard let firstMismatch else { return "no differential mismatch" }
        let json = (try? canonicalJSON()) ?? "<trace encoding failed>\n"
        return "first mismatch \(firstMismatch)\n\(json)"
    }
}
