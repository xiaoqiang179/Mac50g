import Foundation
import Mac50gHost

/// A process-local comparison of physical state. Neither the directory digest
/// nor raw snapshot contents are returned to the model.
enum PreviewEvidence {
    static func stamp(pixels: [UInt8], modifiers: UInt8, levels: [Data], protectedState: String) -> String {
        var data = Data(protectedState.utf8)
        data.append(modifiers)
        data.append(contentsOf: pixels)
        for level in levels { data.append(contentsOf: MachineStateStore.hexDigest(of: level).utf8) }
        return MachineStateStore.hexDigest(of: data)
    }

    static func stamp(_ sample: CalculatorReadback) -> String? {
        guard let pixels = sample.pixels, let modifiers = sample.modifiers,
              let protectedState = sample.protectedState, case let .captured(levels) = sample.stack else { return nil }
        return stamp(pixels: pixels, modifiers: modifiers, levels: levels, protectedState: protectedState)
    }

    static func stamp(_ screen: SandboxScreen) throws -> String {
        guard let levels = screen.capturedStack, let protectedState = screen.protectedState else {
            throw SandboxError.invalidSnapshot
        }
        return stamp(pixels: screen.pixels, modifiers: screen.display.modifiers,
                     levels: levels, protectedState: protectedState)
    }

    // A preview cannot authorize erasing levels and then recreating the old
    // endpoint. Check every transition, including those inside a raw segment.
    static func validate(_ next: SandboxScreen, after previous: SandboxScreen) throws {
        guard let state = previous.protectedState, state == next.protectedState,
              let old = previous.capturedStack, let new = next.capturedStack,
              next.status.displayOn, next.usage.paperBytes == 0, next.capturedPaper?.data.isEmpty == true
        else { throw SandboxError.screenChanged }
        switch next.display.kind {
        case .error, .prompt, .off, .unknown:
            throw SandboxError.screenChanged
        default: break
        }
        if next.display.kind == .mainStack && previous.display.kind == .mainStack {
            let header = HP50gGlyphMatcher.lcdWidth * HP50gGlyphMatcher.defaultHeaderLines
            guard next.pixels.prefix(header) == previous.pixels.prefix(header) else { throw SandboxError.screenChanged }
        }
        guard old != new else { return }
        // Only a visible, nonempty result can consume operands. All lower
        // levels must survive. A bare drop has no replacement result.
        guard next.display.kind == .mainStack, !new.isEmpty, new.count <= old.count + 1,
              new.dropFirst().elementsEqual(old.suffix(new.count - 1)),
              new.count >= old.count || !new.elementsEqual(old.suffix(new.count))
        else { throw SandboxError.screenChanged }
    }

    static func receipt(from start: SandboxScreen, to end: SandboxScreen,
                        path: [String]) throws -> [String: ControlJSONValue] {
        guard let old = start.capturedStack, let new = end.capturedStack,
              end.display.modifiers == 0, !path.isEmpty else { throw SandboxError.screenChanged }
        func identities(_ levels: [Data]) -> ControlJSONValue {
            .array(levels.map { .string(MachineStateStore.hexDigest(of: $0)) })
        }
        var fields: [String: ControlJSONValue] = [
            "before": identities(old), "after": identities(new),
            "lcd": .string(MachineStateStore.hexDigest(of: Data(end.pixels))),
            "origin": .string(try stamp(start)), "path": .array(path.map(ControlJSONValue.string)),
            "from": .string(start.display.kind.rawValue), "to": .string(end.display.kind.rawValue)
        ]
        if old == new { fields["navigation"] = .bool(true) }
        return fields
    }
}
