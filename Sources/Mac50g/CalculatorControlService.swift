import Emu48LegacyCore
import Foundation
import Mac50gHost

// 面向外部进程（如 AI/MCP agent）的 JSON-RPC 2.0 本机控制接口。请求与响应均为
// 换行分隔的 JSON，经 Unix domain socket 传输。只暴露白名单工具，不开放内存、
// 文件或核心全局状态。

enum ControlJSONValue: Codable, Equatable, Sendable {
    case string(String)
    case number(Double)
    case bool(Bool)
    case null
    case array([ControlJSONValue])
    case object([String: ControlJSONValue])

    init(from decoder: Decoder) throws {
        let container = try decoder.singleValueContainer()
        if container.decodeNil() { self = .null; return }
        if let value = try? container.decode(Bool.self) { self = .bool(value); return }
        if let value = try? container.decode(Double.self) { self = .number(value); return }
        if let value = try? container.decode(String.self) { self = .string(value); return }
        if let value = try? container.decode([ControlJSONValue].self) { self = .array(value); return }
        if let value = try? container.decode([String: ControlJSONValue].self) { self = .object(value); return }
        throw DecodingError.dataCorruptedError(
            in: container, debugDescription: "unsupported JSON value")
    }

    func encode(to encoder: Encoder) throws {
        var container = encoder.singleValueContainer()
        switch self {
        case .string(let value): try container.encode(value)
        case .number(let value): try container.encode(value)
        case .bool(let value): try container.encode(value)
        case .null: try container.encodeNil()
        case .array(let value): try container.encode(value)
        case .object(let value): try container.encode(value)
        }
    }
}

struct ControlRequest: Decodable, Sendable {
    let jsonrpc: String
    let id: Int?
    let method: String
    let params: [String: ControlJSONValue]?
}

struct ControlErrorObject: Codable, Sendable {
    let code: Int
    let message: String
}

struct ControlResponse: Codable, Sendable {
    let jsonrpc: String
    let id: Int?
    let result: ControlJSONValue?
    let error: ControlErrorObject?
}

struct ControlRequestError: Error {
    let code: Int
    let message: String

    static func invalidParams(_ message: String) -> ControlRequestError {
        ControlRequestError(code: -32602, message: message)
    }

    static func methodNotFound(_ method: String) -> ControlRequestError {
        ControlRequestError(code: -32601, message: "unknown method \(method)")
    }

    static func internalError(_ message: String) -> ControlRequestError {
        ControlRequestError(code: -32603, message: message)
    }
}

/// 线程安全的计算器控制宿主。EmulatorSession 直接满足该协议；控制处理器可在
/// 任意队列调用这些方法。
protocol CalculatorControlHost: AnyObject {
    func isROMLoaded() -> Bool
    func copyControlState() -> (state: HPEmu48LegacyProbeState, keyboardPending: Bool)
    func copyLCDPixels() -> [UInt8]?
    func copyCalculatorReadback() -> CalculatorReadback
    func readStackDepth() -> (HPEmu48LegacyStatus, UInt32)
    func readStackLevel(
        _ level: UInt32,
        capacity: Int
    ) -> (HPEmu48LegacyStatus, [UInt8])
    /// 读取 HP 82240B 当前纸带的原始协议字节；nil 表示打印机管线尚不可用。
    func copyPrinterRawDataForControl() -> Data?
    /// 注入一次按键 tap。`holdMilliseconds` 为计算器时间毫秒（倍速无关：
    /// 1× 下等于墙钟毫秒；N× 下墙钟按住时长按 1/N 折算，避免高倍速把短按
    /// 放大成过长按住触发过量重复键）。
    func enqueueControlTap(_ key: HP50gKey, holdMilliseconds: UInt64, sessionID: UUID?) -> Bool
    /// 按下或释放一个按键并保持（不自动释放）。`down=true` 按下，`down=false` 释放；
    /// 每个键使用独立来源，可同时按住多个键组成和弦（如按住 leftShift 再按 F1）。
    /// 语义幂等：重复按下/释放不产生额外边沿。
    func holdKey(_ key: HP50gKey, down: Bool)
    func cancelKeyboardInput()
    /// 只释放 AI/control 与 tap 来源。
    func cancelControlKeyboardInput()
    /// 只释放用户键盘来源。
    func cancelUserKeyboardInput()
}

extension EmulatorSession: CalculatorControlHost {}

/// 从 LCD 帧缓冲识别文字的函数；默认走 Vision，测试可注入确定性实现。
typealias DisplayTextRecognizer = (
    _ pixels: [UInt8],
    _ width: Int,
    _ height: Int
) throws -> LCDTextRecognitionResult

/// 界面按键按下/释放的视觉反馈；跨控制队列与主线程传递，故要求 `@Sendable`。
typealias KeyVisualFeedback = @Sendable (HP50gKey, Bool) -> Void
typealias ClearVisualFeedback = @Sendable () -> Void
typealias VisualReleaseScheduler =
    @Sendable (TimeInterval, @escaping @Sendable () -> Void) -> Void

extension Notification.Name {
    /// 外部控制（如 AI/MCP agent）经 `press_keys` 注入按键时，界面按键按下/释放
    /// 的视觉反馈通知。`userInfo` 携带 `key`（HP50gKey）与 `pressed`（Bool）。
    static let mac50gControlKeyVisualState = Notification.Name(
        "Mac50g.ControlKeyVisualState"
    )
    /// AI 任务锁定或释放普通键盘输入。`userInfo["locked"]` 为 Bool。
    static let mac50gControlUserInputLock = Notification.Name(
        "Mac50g.ControlUserInputLock"
    )
}

typealias UserInputLockFeedback = @Sendable (Bool) -> Void

/// 把 JSON-RPC 请求转换成宿主调用并组装结果。纯逻辑、可独立测试。
// gate 保护可变会话状态，宿主通过线程安全的 mailbox 接收按键。
final class CalculatorControlHandler: @unchecked Sendable {
    private static let lcdWidth = HPEmu48LegacyLCDWidth
    private static let lcdHeight = HPEmu48LegacyLCDHeight
    private static let lcdScale = 6
    private static let maximumKeysPerRequest = 256
    private static let maximumIntervalMilliseconds: UInt64 = 5_000
    private static let maximumHoldMilliseconds: UInt64 = 2_000
    private static let defaultLockMilliseconds: UInt64 = 180_000
    private static let maximumLockMilliseconds: UInt64 = 3_600_000
    private static let maximumObjectNibbles = 0x100000

    private let host: CalculatorControlHost
    private let recognizeDisplayText: DisplayTextRecognizer
    private let visualKeyFeedback: KeyVisualFeedback
    private let clearVisualFeedback: ClearVisualFeedback
    private let scheduleVisualRelease: VisualReleaseScheduler
    /// 测试注入的间隔等待。缺省时用可被 `cancel` 打断的条件等待。
    private let waitForKeyInterval: (@Sendable (TimeInterval) -> Void)?
    private let keyByName: [String: HP50gKey]
    private let keyNameList: [String]
    /// 串行化按键序列与其它控制状态。等待间隔时会放开，让 `cancel` 和读屏能进来。
    private let gate = NSCondition()
    private var retired = false
    private var pressEpoch = 0
    private var pressActive = false
    // 只有同一把锁下取得的稳定起点才可绑定新批次。已经提交的批次允许在重连后只读复核。
    private var inputBaseline: (session: UUID, input: ControlInputProgress)?
    private var lastWrite: (session: UUID, id: String, start: ControlInputProgress, count: Int)?
    /// 当前由外部控制按住、尚未释放的按键（供幂等与视觉反馈、`heldKeys` 回报）。
    private var heldKeys: Set<HP50gKey> = []
    /// 输入锁只属于拿到 token 的那一次 lock。到期或持有者 unlock 才会放开。
    private var userInputLocked: Bool { lockToken != nil }
    private var lockToken: String?
    private var inputStopped = false
    private var lockExpiresAt: Date?
    private var lockExpiration: DispatchWorkItem?
    private let now: @Sendable () -> Date
    private let makeLockToken: @Sendable () -> String
    private let userInputLockFeedback: UserInputLockFeedback

    /// 视觉反馈的最短保持时长，与 worker `KeyboardInputState.minimumHold` 对齐，
    /// 保证即使 `holdMs` 为 0 时按键仍有一段可见的按下高亮。
    private static let minimumVisualHold: TimeInterval = 0.05

    init(
        host: CalculatorControlHost,
        recognizeDisplayText: @escaping DisplayTextRecognizer = {
            pixels, width, height in
            try LCDTextRecognizer.recognize(
                pixels: pixels,
                width: width,
                height: height,
                scale: CalculatorControlHandler.lcdScale
            )
        },
        visualKeyFeedback: @escaping KeyVisualFeedback = { key, pressed in
            DispatchQueue.main.async {
                NotificationCenter.default.post(
                    name: .mac50gControlKeyVisualState,
                    object: nil,
                    userInfo: ["key": key, "pressed": pressed]
                )
            }
        },
        clearVisualFeedback: @escaping ClearVisualFeedback = {
            DispatchQueue.main.async {
                NotificationCenter.default.post(
                    name: .mac50gControlKeyVisualState,
                    object: nil,
                    userInfo: ["clearAll": true]
                )
            }
        },
        scheduleVisualRelease: @escaping VisualReleaseScheduler = { delay, work in
            DispatchQueue.main.asyncAfter(deadline: .now() + delay, execute: work)
        },
        waitForKeyInterval: (@Sendable (TimeInterval) -> Void)? = nil,
        now: @escaping @Sendable () -> Date = Date.init,
        makeLockToken: @escaping @Sendable () -> String = { UUID().uuidString },
        userInputLockFeedback: @escaping UserInputLockFeedback = { locked in
            DispatchQueue.main.async {
                NotificationCenter.default.post(
                    name: .mac50gControlUserInputLock,
                    object: nil,
                    userInfo: ["locked": locked]
                )
            }
        }
    ) {
        self.host = host
        self.recognizeDisplayText = recognizeDisplayText
        self.visualKeyFeedback = visualKeyFeedback
        self.clearVisualFeedback = clearVisualFeedback
        self.scheduleVisualRelease = scheduleVisualRelease
        self.waitForKeyInterval = waitForKeyInterval
        self.now = now
        self.makeLockToken = makeLockToken
        self.userInputLockFeedback = userInputLockFeedback
        var mapping: [String: HP50gKey] = [:]
        for key in HP50gKey.allCases {
            mapping[key.rawValue] = key
        }
        keyByName = mapping
        keyNameList = HP50gKey.allCases.map(\.rawValue)
    }

    func handle(_ request: ControlRequest) -> ControlResponse {
        do {
            let result: ControlJSONValue
            switch request.method {
            case "press_keys":
                result = try pressKeys(request.params ?? [:])
            default:
                result = try withGate {
                    guard !retired else { throw ControlRequestError.internalError("calculator closed") }
                    return try dispatch(method: request.method, params: request.params ?? [:])
                }
            }
            return ControlResponse(
                jsonrpc: "2.0", id: request.id, result: result, error: nil)
        } catch let error as ControlRequestError {
            return ControlResponse(
                jsonrpc: "2.0", id: request.id, result: nil,
                error: ControlErrorObject(code: error.code, message: error.message))
        } catch {
            return ControlResponse(
                jsonrpc: "2.0", id: request.id, result: nil,
                error: ControlErrorObject(
                    code: -32603, message: error.localizedDescription))
        }
    }

    private func dispatch(
        method: String,
        params: [String: ControlJSONValue]
    ) throws -> ControlJSONValue {
        expireInputLockIfNeeded()
        switch method {
        case "get_capabilities": return getCapabilities()
        case "get_status": return try getStatus()
        case "hold_key": return try holdKey(params)
        case "cancel": return try cancelActiveKeys(params)
        case "read_display": return readDisplay()
        case "read_display_text": return readDisplayText()
        case "read_stack": return try readStack(params)
        case "read_stack_snapshot": return try readStackSnapshot(params)
        case "read_printer": return readPrinter()
        case "lock_input": return try lockInput(params)
        case "unlock_input": return try unlockInput(params)
        default:
            throw ControlRequestError.methodNotFound(method)
        }
    }

    private func getCapabilities() -> ControlJSONValue {
        .object([
            "model": .string("HP50g"),
            "lcdWidth": .number(Double(Self.lcdWidth)),
            "lcdHeight": .number(Double(Self.lcdHeight)),
            "keys": .array(keyNameList.map { .string($0) }),
            "tools": .array([
                "get_capabilities", "get_status", "press_keys", "hold_key",
                "read_display", "read_display_text", "read_stack", "read_stack_snapshot",
                "read_printer", "cancel",
                "lock_input", "unlock_input"
            ].map { .string($0) })
        ])
    }

    private func getStatus() throws -> ControlJSONValue {
        let (state, keyboardPending) = host.copyControlState()
        let (depthStatus, depth) = host.readStackDepth()
        return .object([
            "romLoaded": .bool(host.isROMLoaded()),
            "shutdown": .bool(state.displayOn == 0),
            "cpuIdle": .bool(state.shutdown != 0),
            "keyboardPending": .bool(keyboardPending),
            "programCounter": .number(Double(state.programCounter)),
            "cycles": .number(Double(state.cycles)),
            "stackDepth": .number(Double(depth)),
            "stackDepthValid": .bool(depthStatus == HPEmu48LegacyStatusOK),
            "heldKeys": .array(heldKeys.map(\.rawValue).sorted().map(ControlJSONValue.string)),
            "inputLocked": .bool(userInputLocked)
        ])
    }

    private func lockInput(
        _ params: [String: ControlJSONValue]
    ) throws -> ControlJSONValue {
        if userInputLocked {
            throw ControlRequestError.invalidParams("user input already locked")
        }
        let requested = try uint64(
            params["ttlMs"], name: "ttlMs", maximum: Self.maximumLockMilliseconds)
        let ttlMs = requested == 0 ? Self.defaultLockMilliseconds : requested
        let token = makeLockToken()
        // 锁定前无令牌客户端的长按和待发序列不得进入新会话。
        revokeControlInput()
        lockToken = token
        lockExpiresAt = now().addingTimeInterval(Double(ttlMs) / 1_000)
        armLockExpiration(after: Double(ttlMs) / 1_000)
        userInputLockFeedback(true)
        host.cancelUserKeyboardInput()
        return .object([
            "ok": .bool(true),
            "locked": .bool(true),
            "token": .string(token),
            "ttlMs": .number(Double(ttlMs)),
        ])
    }

    private func unlockInput(
        _ params: [String: ControlJSONValue]
    ) throws -> ControlJSONValue {
        if !userInputLocked {
            return .object(["ok": .bool(true), "locked": .bool(false)])
        }
        let token = try optionalString(params["token"], name: "token")
        guard token == lockToken else {
            throw ControlRequestError.invalidParams("unlock token does not match")
        }
        clearInputLock()
        return .object(["ok": .bool(true), "locked": .bool(false)])
    }

    /// 这些状态变更与按键入队共用 gate。先撤销旧输入，再移交用户或下一会话。
    private func expireInputLockIfNeeded() {
        guard userInputLocked, let lockExpiresAt, now() >= lockExpiresAt else { return }
        clearInputLock()
    }

    private func clearInputLock() {
        revokeControlInput()
        inputBaseline = nil
        lockToken = nil
        inputStopped = false
        lockExpiresAt = nil
        lockExpiration?.cancel()
        lockExpiration = nil
        userInputLockFeedback(false)
    }

    private func armLockExpiration(after seconds: TimeInterval) {
        lockExpiration?.cancel()
        let item = DispatchWorkItem { [weak self] in
            guard let self else { return }
            self.gate.lock()
            defer { self.gate.unlock() }
            self.expireInputLockIfNeeded()
        }
        lockExpiration = item
        DispatchQueue.global(qos: .utility).asyncAfter(
            deadline: .now() + seconds, execute: item)
    }

    private func optionalString(
        _ value: ControlJSONValue?,
        name: String
    ) throws -> String? {
        switch value {
        case nil:
            return nil
        case .string(let text):
            return text
        default:
            throw ControlRequestError.invalidParams("\(name) must be a string")
        }
    }

    private func pressKeys(
        _ params: [String: ControlJSONValue]
    ) throws -> ControlJSONValue {
        let names = try stringArray(params["keys"], name: "keys")
        guard names.count <= Self.maximumKeysPerRequest else {
            throw ControlRequestError.invalidParams(
                "keys exceeds \(Self.maximumKeysPerRequest) entries")
        }
        let intervalMs = try uint64(
            params["intervalMs"], name: "intervalMs", maximum: Self.maximumIntervalMilliseconds)
        let holdMs = try uint64(
            params["holdMs"], name: "holdMs", maximum: Self.maximumHoldMilliseconds)

        var resolved: [(name: String, key: HP50gKey)] = []
        var unknown: [String] = []
        for name in names {
            if let key = keyByName[name] {
                resolved.append((name, key))
            } else {
                unknown.append(name)
            }
        }
        if !unknown.isEmpty {
            throw ControlRequestError.invalidParams(
                "unknown keys: \(unknown.joined(separator: ", "))")
        }

        let token = try optionalString(params["token"], name: "token")
        let sessionID: UUID?
        if let text = try optionalString(params["sessionID"], name: "sessionID") {
            guard token != nil, let id = UUID(uuidString: text) else {
                throw ControlRequestError.invalidParams("sessionID requires token and a valid UUID")
            }
            sessionID = id
        } else {
            sessionID = nil
        }
        let writeID = try optionalString(params["writeID"], name: "writeID")
        if let writeID, sessionID == nil || UUID(uuidString: writeID) == nil {
            throw ControlRequestError.invalidParams("writeID requires sessionID and a valid UUID")
        }
        guard let epoch = try beginPress(token: token) else {
            return pressResult([], cancelled: true)
        }
        defer { endPress() }

        var start: ControlInputProgress?
        var accepted: [String] = []
        for (index, item) in resolved.enumerated() {
            let sent = withGate {
                expireInputLockIfNeeded()
                guard epoch == pressEpoch, token == lockToken else { return false }
                guard enqueueVisualKeyTap(item.key, holdMilliseconds: holdMs, sessionID: sessionID) else { return false }
                if index == 0 {
                    if inputBaseline?.session == sessionID { start = inputBaseline?.input }
                    inputBaseline = nil
                }
                lastWrite = nil
                if index == resolved.count - 1, let sessionID, let writeID, let start {
                    lastWrite = (sessionID, writeID, start, resolved.count)
                }
                return true
            }
            if !sent {
                return pressResult(accepted, cancelled: true)
            }
            accepted.append(item.name)
            // 连续同键也必须留出间隔：只在最后一个位置跳过等待。
            let hasNext = intervalMs != 0 && index < resolved.count - 1
            if hasNext && !pauseBetweenKeys(epoch: epoch, milliseconds: intervalMs) {
                return pressResult(accepted, cancelled: true)
            }
        }
        return pressResult(accepted, cancelled: false)
    }

    private func pressResult(_ accepted: [String], cancelled: Bool) -> ControlJSONValue {
        .object([
            "accepted": .array(accepted.map { .string($0) }),
            "rejected": .array([]),
            "cancelled": .bool(cancelled),
        ])
    }

    private func requireOwner(_ token: String?) throws {
        // 未锁定时仅允许无令牌客户端，过期任务不可退化为普通客户端。
        guard token == lockToken else {
            throw ControlRequestError.invalidParams("input token does not match")
        }
    }

    private func requireWriteAccess(_ token: String?) throws {
        try requireOwner(token)
        guard !inputStopped else {
            throw ControlRequestError.invalidParams("input stopped for this lock")
        }
    }

    /// 排队前就记录取消代次，避免排队请求被唤醒后归到另一个会话。
    private func beginPress(token: String?) throws -> Int? {
        gate.lock()
        defer { gate.unlock() }
        guard !retired else { throw ControlRequestError.internalError("calculator closed") }
        expireInputLockIfNeeded()
        try requireWriteAccess(token)
        let epoch = pressEpoch
        while pressActive && epoch == pressEpoch {
            gate.wait()
            expireInputLockIfNeeded()
        }
        guard epoch == pressEpoch else { return nil }
        pressActive = true
        return epoch
    }

    private func endPress() {
        gate.lock()
        pressActive = false
        gate.broadcast()
        gate.unlock()
    }

    /// 返回 false 表示这段间隔被 `cancel` 打断，调用方应停止注入后续键。
    private func pauseBetweenKeys(epoch: Int, milliseconds: UInt64) -> Bool {
        let seconds = Double(milliseconds) / 1_000
        if let waitForKeyInterval {
            waitForKeyInterval(seconds)
            return withGate { pressEpoch == epoch }
        }
        gate.lock()
        defer { gate.unlock() }
        let deadline = Date().addingTimeInterval(seconds)
        while pressEpoch == epoch {
            if !gate.wait(until: deadline) {
                return pressEpoch == epoch
            }
        }
        return false
    }

    private func cancelActiveKeys(
        _ params: [String: ControlJSONValue]
    ) throws -> ControlJSONValue {
        let token = try optionalString(params["token"], name: "token")
        let stop = try params["stopInput"].map { try bool($0, name: "stopInput") } ?? false
        guard !stop || token != nil else {
            throw ControlRequestError.invalidParams("stopInput requires token")
        }
        guard token == lockToken else {
            return .object(["ok": .bool(false), "cancelled": .bool(false)])
        }
        // 取消可能先于传输中的发键请求到达。持锁封写与清队列共用 gate，保留只读核验，
        // 普通 cancel 不能恢复写入，只有解锁或到期才能结束这次限制。
        if stop { inputStopped = true }
        revokeControlInput()
        if stop { return .object(["ok": .bool(true), "inputStopped": .bool(true)]) }
        return .object(["ok": .bool(true)])
    }

    private func revokeControlInput() {
        pressEpoch &+= 1
        heldKeys.removeAll()
        host.cancelControlKeyboardInput()
        clearVisualFeedback()
        gate.broadcast()
    }

    /// 仅供本机宿主停止服务或用户紧急停止，外部请求仍须校验归属。
    func stopInput(retiring: Bool = false) {
        withGate {
            if retiring { retired = true }
            if userInputLocked { clearInputLock() }
            else { revokeControlInput() }
        }
    }

    private func withGate<T>(_ body: () throws -> T) rethrows -> T {
        gate.lock()
        defer { gate.unlock() }
        return try body()
    }

    /// 注入一次按键 tap，并同步发布按下/释放视觉反馈，使屏幕按键与鼠标点击一样高亮。
    private func enqueueVisualKeyTap(
        _ key: HP50gKey, holdMilliseconds: UInt64, sessionID: UUID?
    ) -> Bool {
        guard host.enqueueControlTap(
            key, holdMilliseconds: holdMilliseconds, sessionID: sessionID
        ) else { return false }
        visualKeyFeedback(key, true)
        let hold = max(Double(holdMilliseconds) / 1_000, Self.minimumVisualHold)
        scheduleVisualRelease(hold) { [visualKeyFeedback] in
            visualKeyFeedback(key, false)
        }
        return true
    }

    /// 按住/释放一个按键（组合键基础）。`down=true` 按下并保持（直到显式释放或
    /// `cancel`），`down=false` 释放。重复按下/释放由 heldKeys 幂等去重，视觉反馈
    /// 只在状态实际改变时发出。
    private func holdKey(
        _ params: [String: ControlJSONValue]
    ) throws -> ControlJSONValue {
        try requireWriteAccess(optionalString(params["token"], name: "token"))
        let name = try string(params["key"], name: "key")
        guard let key = keyByName[name] else {
            return .object([
                "accepted": .bool(false),
                "key": .string(name),
                "reason": .string("unknown key")
            ])
        }
        let down = try bool(params["down"], name: "down")
        let changed = heldKeys.contains(key) != down
        if down {
            if heldKeys.insert(key).inserted {
                visualKeyFeedback(key, true)
            }
            host.holdKey(key, down: true)
        } else {
            host.holdKey(key, down: false)
            if heldKeys.remove(key) != nil {
                visualKeyFeedback(key, false)
            }
        }
        return .object([
            "accepted": .bool(true),
            "changed": .bool(changed),
            "key": .string(name),
            "down": .bool(down),
            "held": .bool(heldKeys.contains(key)),
            "heldKeys": .array(
                heldKeys.sorted { $0.rawValue < $1.rawValue }
                    .map { .string($0.rawValue) })
        ])
    }

    private func readDisplay() -> ControlJSONValue {
        displayResult(host.copyLCDPixels(), includeBitmap: true)
    }

    private func displayResult(_ pixels: [UInt8]?, includeBitmap: Bool) -> ControlJSONValue {
        guard let pixels else {
            return .object(["available": .bool(false)])
        }
        var result: [String: ControlJSONValue] = [
            "available": .bool(true),
            "width": .number(Double(Self.lcdWidth)),
            "height": .number(Double(Self.lcdHeight)),
            "pixelsBase64": .string(Data(pixels).base64EncodedString())
        ]
        if pixels.count == Self.lcdWidth * Self.lcdHeight {
            let screen = HP50gLCDRecognition.recognize(pixels: pixels)
            result.merge(displayFields(screen)) { _, value in value }
        }
        if includeBitmap, let bitmap = try? LCDFrameDump.textBitmap(
            pixels: pixels,
            width: Self.lcdWidth,
            height: Self.lcdHeight
        ) {
            result["textBitmap"] = .string(bitmap)
        }
        if let png = try? LCDImageRenderer.pngData(
            pixels: pixels,
            width: Self.lcdWidth,
            height: Self.lcdHeight,
            scale: Self.lcdScale
        ) {
            result["pngBase64"] = .string(png.base64EncodedString())
        }
        return .object(result)
    }

    private func readPrinter() -> ControlJSONValue {
        guard let rawData = host.copyPrinterRawDataForControl() else {
            return .object(["available": .bool(false)])
        }
        return printerResult(rawData)
    }

    private func printerResult(_ rawData: Data, paperID: UUID? = nil) -> ControlJSONValue {
        let lines = HP82240PaperTextDecoder.decode(rawData)
        var result: [String: ControlJSONValue] = [
            "available": .bool(true),
            "bytes": .number(Double(rawData.count)),
            "lineCount": .number(Double(lines.count)),
            "graphicsLineCount": .number(Double(lines.filter(\.containsGraphics).count)),
            "text": .string(lines.map(\.text).joined(separator: "\n")),
        ]
        if let paperID {
            result["paperID"] = .string(paperID.uuidString)
            result["rawBase64"] = .string(rawData.base64EncodedString())
        }
        return .object(result)
    }

    private func readStackSnapshot(
        _ params: [String: ControlJSONValue]
    ) throws -> ControlJSONValue {
        guard params.keys.allSatisfy({ $0 == "token" }) else {
            throw ControlRequestError.invalidParams("read_stack_snapshot only accepts token")
        }
        let token = try optionalString(params["token"], name: "token")
        if let token { try requireOwner(token) }
        let sample = host.copyCalculatorReadback()
        // LCD 独立取证。旧接口的栈文字回退不能当作屏幕识别结果。
        let pixels = sample.pixels.flatMap { $0.count == Self.lcdWidth * Self.lcdHeight ? $0 : nil }
        var result = ["display": displayResult(pixels, includeBitmap: false)]
        result["sessionID"] = sample.identity.map { .string($0.id.uuidString) } ?? .null
        result["model"] = sample.identity?.model.map { .string($0) } ?? .null
        result["rom"] = sample.identity?.rom.map { .string($0) } ?? .null
        result["modifiers"] = sample.modifiers.map { .number(Double($0)) } ?? .null
        if let input = sample.inputProgress { result["inputRevision"] = .number(Double(input.presses)) }
        switch sample.paper {
        case let .captured(id, data):
            result["printer"] = printerResult(data, paperID: id)
        case .oversized:
            result["printer"] = .object(["available": .bool(false), "reason": .string("byte_limit")])
        case .unavailable:
            result["printer"] = .object(["available": .bool(false)])
        }
        // 两次 tap 间 worker 可能短暂空闲，序列尚未发完时仍不能确认栈。
        let stack = pressActive || !heldKeys.isEmpty ? .unavailable("busy") : sample.stack
        let complete: Bool
        switch stack {
        case let .captured(levels):
            complete = true
            result["available"] = .bool(true)
            result["depth"] = .number(Double(levels.count))
            result["levels"] = .array(levels.enumerated().map { index, data in
                .object([
                    "level": .number(Double(index + 1)),
                    "nibbleCount": .number(Double(data.count)),
                    "nibblesBase64": .string(data.base64EncodedString())
                ])
            })
        case let .poweredOff(levels):
            complete = true
            result["available"] = .bool(false)
            result["reason"] = .string("shutdown")
            result["depth"] = .null
            result["levels"] = .array([])
            // 仅持锁者能核对开机前的原始对象，摘要顺序和字节表示与序列执行器一致。
            if token != nil {
                result["shutdownIdentities"] = .array(levels.map {
                    .string(MachineStateStore.hexDigest(of: $0))
                })
            }
        case let .unavailable(reason, depth):
            complete = false
            result["available"] = .bool(false)
            result["reason"] = .string(reason)
            result["depth"] = depth.map { .number(Double($0)) } ?? .null
            result["levels"] = .array([])
        }
        // 栈读取与识字期间 gate 会阻塞过期回调，离开前再次按实际时间核验，且绝不返回令牌。
        if let token {
            expireInputLockIfNeeded()
            try requireOwner(token)
            // ON 也必须从同一会话的完整快照起算，入队本身不能证明按键已释放。
            if complete, let session = sample.identity?.id, let input = sample.inputProgress {
                inputBaseline = (session, input)
                if let lastWrite, lastWrite.session == session, input.confirms(lastWrite.count, since: lastWrite.start) {
                    result["lastWriteID"] = .string(lastWrite.id)
                }
            }
        }
        result["ownerVerified"] = .bool(token != nil)
        return .object(result)
    }

    private func displayFields(_ screen: HP50gLCDRecognitionResult) -> [String: ControlJSONValue] {
        func coordinates(_ box: HP50gLCDBounds) -> [String: ControlJSONValue] {
            ["x": .number(Double(box.x)), "y": .number(Double(box.y)),
             "width": .number(Double(box.width)), "height": .number(Double(box.height))]
        }
        let elements = screen.elements.map { element -> ControlJSONValue in
            var fields = coordinates(element.bounds)
            fields["text"] = .string(element.text)
            fields["inverted"] = .bool(element.inverted)
            fields["selected"] = element.selected.map(ControlJSONValue.bool) ?? .null
            if let key = element.key { fields["key"] = .string(key) }
            if let box = element.selectionBounds {
                fields["selectionBounds"] = .object(coordinates(box))
            }
            return .object(fields)
        }
        return [
            "available": .bool(true),
            "width": .number(Double(screen.width)), "height": .number(Double(screen.height)),
            "text": .string(screen.text), "elements": .array(elements),
            "unrecognizedRegions": .array(screen.unrecognizedRegions.map { .object(coordinates($0)) }),
            "mainRegionUnrecognizedRatio": .number(screen.mainRegionUnrecognizedRatio)
        ]
    }

    private func readDisplayText() -> ControlJSONValue {
        guard let pixels = host.copyLCDPixels(), pixels.count == Self.lcdWidth * Self.lcdHeight else {
            return .object(["available": .bool(false)])
        }
        let screen = HP50gLCDRecognition.recognize(pixels: pixels)
        var result = displayFields(screen)
        // 空屏跳过 Vision，避免关机时冷启动阻塞。
        if !pixels.contains(1) {
            result["method"] = .string("blank")
            result["averageConfidence"] = .number(1)
        } else if !screen.text.isEmpty {
            result["method"] = .string("glyph")
            // 兼容旧字段。字形路径报告正文墨迹覆盖率，不代表字符正确概率。
            result["averageConfidence"] = .number(1 - screen.mainRegionUnrecognizedRatio)
            if screen.mainRegionUnrecognizedRatio > 0.5,
               !screen.elements.contains(where: { $0.selected == true }),
               let stack = readStackSummary() {
                result["method"] = .string("glyph+stack")
                result["stackSummary"] = .string(stack)
                result["text"] = .string(screen.text + "\n" + stack)
            }
        } else {
            // Vision 与补充栈值均无对应字格，不能为其编造坐标。
            do {
                let recognition = try recognizeDisplayText(pixels, Self.lcdWidth, Self.lcdHeight)
                result["text"] = .string(recognition.text)
                result["method"] = .string("vision")
                result["averageConfidence"] = .number(Double(recognition.averageConfidence))
            } catch {
                result["available"] = .bool(false)
                result["error"] = .string(error.localizedDescription)
            }
        }
        return .object(result)
    }

    /// 读取栈顶至栈底各层的确定性解码值，用于“屏幕大字旋转读不出”时回退。
    /// 只读、无副作用；深度读取失败即停止。返回 `1: <值>` 逐行拼接，无内容时 nil。
    private func readStackSummary() -> String? {
        let (depthStatus, depth) = host.readStackDepth()
        guard depthStatus == HPEmu48LegacyStatusOK, depth > 0 else { return nil }
        var lines: [String] = []
        let limit = min(Int(depth), 200)
        for level in 1...limit {
            let (status, nibbles) = host.readStackLevel(
                UInt32(level), capacity: Self.maximumObjectNibbles)
            guard status == HPEmu48LegacyStatusOK else { break }
            let decoded = Self.decodeStackObject(nibbles)
            lines.append("\(level): \(decoded.text ?? "[未解码]")")
        }
        return lines.isEmpty ? nil : lines.joined(separator: "\n")
    }

    private func readStack(
        _ params: [String: ControlJSONValue]
    ) throws -> ControlJSONValue {
        let level = try uint64(params["level"], name: "level", maximum: 1_000_000)
        let (depthStatus, depth) = host.readStackDepth()
        guard depthStatus == HPEmu48LegacyStatusOK else {
            return .object([
                "available": .bool(false),
                "status": .number(Double(depthStatus.rawValue))
            ])
        }
        let (status, nibbles) = host.readStackLevel(
            UInt32(level), capacity: Self.maximumObjectNibbles)
        guard status == HPEmu48LegacyStatusOK else {
            return .object([
                "available": .bool(false),
                "depth": .number(Double(depth)),
                "status": .number(Double(status.rawValue))
            ])
        }
        var result: [String: ControlJSONValue] = [
            "available": .bool(true),
            "depth": .number(Double(depth)),
            "level": .number(Double(level)),
            "nibbleCount": .number(Double(nibbles.count)),
            "nibblesBase64": .string(Data(nibbles).base64EncodedString())
        ]
        let decoded = Self.decodeStackObject(nibbles)
        if let objectType = decoded.objectType {
            result["objectType"] = .string(objectType)
        }
        if let text = decoded.text {
            result["text"] = .string(text)
        }
        return .object(result)
    }

    /// 把栈层对象的原始 nibbles 解码为人类可读文本。只读、无副作用；解码失败或
    /// 不支持的对象类型时返回 nil，不抛出协议错误。
    private static func decodeStackObject(
        _ nibbles: [UInt8]
    ) -> (objectType: String?, text: String?) {
        var type = HPEmu48LegacyRPLObjectTypeUnsupported
        var textBuffer = [CChar](repeating: 0, count: 256)
        let status: HPEmu48LegacyStatus = nibbles.withUnsafeBufferPointer { buffer in
            textBuffer.withUnsafeMutableBufferPointer { text in
                hpemu48_legacy_rpl_decode_object(
                    buffer.baseAddress,
                    buffer.count,
                    text.baseAddress,
                    text.count,
                    &type
                )
            }
        }
        guard status == HPEmu48LegacyStatusOK,
              type != HPEmu48LegacyRPLObjectTypeUnsupported else {
            return (nil, nil)
        }
        let objectType: String
        switch type {
        case HPEmu48LegacyRPLObjectTypeInteger: objectType = "integer"
        case HPEmu48LegacyRPLObjectTypeReal: objectType = "real"
        case HPEmu48LegacyRPLObjectTypeComplex: objectType = "complex"
        case HPEmu48LegacyRPLObjectTypeString: objectType = "string"
        default: objectType = "unknown"
        }
        let text = textBuffer.withUnsafeBufferPointer { buffer in
            String(cString: buffer.baseAddress!)
        }
        return (objectType, text)
    }

    private func stringArray(
        _ value: ControlJSONValue?,
        name: String
    ) throws -> [String] {
        guard case .array(let elements)? = value else {
            throw ControlRequestError.invalidParams("\(name) must be an array")
        }
        return try elements.map { element in
            guard case .string(let text) = element else {
                throw ControlRequestError.invalidParams(
                    "\(name) must contain only strings")
            }
            return text
        }
    }

    private func string(
        _ value: ControlJSONValue?,
        name: String
    ) throws -> String {
        guard case .string(let text)? = value else {
            throw ControlRequestError.invalidParams("\(name) must be a string")
        }
        return text
    }

    private func bool(
        _ value: ControlJSONValue?,
        name: String
    ) throws -> Bool {
        guard case .bool(let flag)? = value else {
            throw ControlRequestError.invalidParams("\(name) must be a boolean")
        }
        return flag
    }

    private func uint64(
        _ value: ControlJSONValue?,
        name: String,
        maximum: UInt64
    ) throws -> UInt64 {
        let number: Double
        switch value {
        case .number(let parsed): number = parsed
        case nil: return 0
        default:
            throw ControlRequestError.invalidParams("\(name) must be a number")
        }
        guard number >= 0, number <= Double(maximum),
              number.rounded() == number else {
            throw ControlRequestError.invalidParams(
                "\(name) must be an integer in 0...\(maximum)")
        }
        return UInt64(number)
    }
}

/// Unix domain socket 上的 JSON-RPC 服务。accept 循环只接收连接；每个连接在独立队列上
/// 读请求并写回响应，因此一段 `press_keys` 的间隔等待不会堵住随后的 `cancel` 或读屏。
/// socket 文件权限固定为 0600。
final class CalculatorControlService {
    private let handler: CalculatorControlHandler
    private let queue = DispatchQueue(label: "Mac50g.ControlService")
    private let connections = DispatchQueue(
        label: "Mac50g.ControlConnection", attributes: .concurrent)
    private var listenSocket: Int32 = -1
    private var acceptNonBlocking = false
    private var source: DispatchSourceRead?

    var socketPath: String?

    init(handler: CalculatorControlHandler) {
        self.handler = handler
    }

    func start(at path: String) throws {
        stop()
        unlink(path)

        let socketFD = socket(AF_UNIX, SOCK_STREAM, 0)
        guard socketFD >= 0 else {
            throw ControlServiceError.posix(errno)
        }
        var address = sockaddr_un()
        address.sun_family = sa_family_t(AF_UNIX)
        withUnsafeMutablePointer(to: &address.sun_path) { pointer in
            path.withCString { source in
                let destination = UnsafeMutableRawPointer(pointer)
                    .assumingMemoryBound(to: CChar.self)
                _ = memcpy(destination, source, strlen(source) + 1)
            }
        }
        let addressLength = socklen_t(MemoryLayout<sockaddr_un>.size)
        let bindResult = withUnsafePointer(to: &address) { pointer in
            pointer.withMemoryRebound(to: sockaddr.self, capacity: 1) {
                bind(socketFD, $0, addressLength)
            }
        }
        guard bindResult == 0 else {
            close(socketFD)
            throw ControlServiceError.posix(errno)
        }
        chmod(path, S_IRUSR | S_IWUSR)
        let flags = fcntl(socketFD, F_GETFL)
        acceptNonBlocking = flags >= 0 && fcntl(socketFD, F_SETFL, flags | O_NONBLOCK) == 0
        guard listen(socketFD, 16) == 0 else {
            close(socketFD)
            throw ControlServiceError.posix(errno)
        }

        listenSocket = socketFD
        socketPath = path

        let source = DispatchSource.makeReadSource(
            fileDescriptor: socketFD, queue: queue)
        source.setEventHandler { [weak self] in
            self?.acceptAndServe()
        }
        source.setCancelHandler {
            close(socketFD)
        }
        source.resume()
        self.source = source
    }

    func stop(retiring: Bool = false) {
        // 监听停止后，已接受的连接仍可能有请求在途中。交还内核时一并失效。
        if listenSocket >= 0 || retiring { handler.stopInput(retiring: retiring) }
        acceptNonBlocking = false
        source?.cancel()
        source = nil
        // listen socket 由 source 的 cancel handler 关闭；这里不能再 close 一次，
        // 否则异步 cancel handler 可能关掉已经被下一连接复用的文件描述符。
        listenSocket = -1
        if let socketPath {
            unlink(socketPath)
        }
        socketPath = nil
    }

    private func acceptAndServe() {
        if !acceptNonBlocking {
            let clientFD = accept(listenSocket, nil, nil)
            guard clientFD >= 0 else { return }
            handoff(clientFD)
            return
        }
        while true {
            let clientFD = accept(listenSocket, nil, nil)
            if clientFD < 0 { return }
            handoff(clientFD)
        }
    }

    private func handoff(_ clientFD: Int32) {
        // 监听 socket 的 O_NONBLOCK 在 macOS 上会被 accept 继承；连接处理需要阻塞读，
        // 否则客户端稍晚才发请求时 read 立即 EAGAIN，被误当成断连并关闭连接。
        let flags = fcntl(clientFD, F_GETFL)
        if flags >= 0 {
            _ = fcntl(clientFD, F_SETFL, flags & ~O_NONBLOCK)
        }
        // 客户端可能在响应写出前断开。忽略 SIGPIPE，让 send 返回 EPIPE 后正常关闭连接。
        var noSigPipe: Int32 = 1
        _ = setsockopt(
            clientFD, SOL_SOCKET, SO_NOSIGPIPE, &noSigPipe,
            socklen_t(MemoryLayout<Int32>.size))
        connections.async { [weak self] in
            guard let self else {
                close(clientFD)
                return
            }
            self.serve(clientFD)
            close(clientFD)
        }
    }

    private func serve(_ clientFD: Int32) {
        var buffer = [UInt8]()
        var readBuffer = [UInt8](repeating: 0, count: 4096)
        while true {
            let count = readBuffer.withUnsafeMutableBytes {
                read(clientFD, $0.baseAddress, $0.count)
            }
            if count < 0 {
                if errno == EINTR { continue }
                return
            }
            if count == 0 { return }
            buffer.append(contentsOf: readBuffer[..<count])
            while let newline = buffer.firstIndex(of: 0x0A) {
                let line = Array(buffer[..<newline])
                buffer.removeFirst(newline + 1)
                guard !line.isEmpty else { continue }
                guard let responseData = process(line) else { continue }
                write(clientFD, responseData)
            }
            guard buffer.count < (1 << 20) else { return }
        }
    }

    private func process(_ line: [UInt8]) -> Data? {
        guard let request = try? JSONDecoder().decode(
            ControlRequest.self, from: Data(line)) else {
            return encoded(ControlResponse(
                jsonrpc: "2.0", id: nil, result: nil,
                error: ControlErrorObject(
                    code: -32700, message: "parse error")))
        }
        return encoded(handler.handle(request))
    }

    private func encoded(_ response: ControlResponse) -> Data? {
        guard let data = try? JSONEncoder().encode(response) else { return nil }
        return data + [0x0A]
    }

    private func write(_ fileDescriptor: Int32, _ data: Data) {
        data.withUnsafeBytes { raw in
            var written = 0
            let total = raw.count
            while written < total {
                let result = send(
                    fileDescriptor,
                    raw.baseAddress!.advanced(by: written),
                    total - written,
                    0)
                guard result > 0 else { return }
                written += result
            }
        }
    }
}

enum ControlServiceError: LocalizedError {
    case posix(Int32)

    var errorDescription: String? {
        switch self {
        case .posix(let code):
            return "control socket error \(code)"
        }
    }
}
