import Mac50gL10n
import AppKit
import WebKit

public extension Notification.Name {
    static let agentDebuggerRequested = Notification.Name("Mac50g.agentDebuggerRequested")
}

// The page may specify only a run ID. Reject paths and never send log contents or authorization details back.
@MainActor
final class AIDebuggerScriptHandler: NSObject, WKScriptMessageHandler {
    static let messageName = "mac50gShowRun"
    var allowedPort: Int?

    func runID(_ body: Any, mainFrame: Bool, scheme: String, host: String, port: Int) -> UUID? {
        guard mainFrame, scheme == "http", host == "127.0.0.1", let allowedPort, port == allowedPort,
              let text = body as? String, text.utf8.count == 36,
              let id = UUID(uuidString: text), id.uuidString.lowercased() == text.lowercased() else { return nil }
        return id
    }

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        let frame = message.frameInfo
        let origin = frame.securityOrigin
        guard let id = runID(message.body, mainFrame: frame.isMainFrame,
                             scheme: origin.protocol, host: origin.host, port: origin.port) else { return }
        NotificationCenter.default.post(name: .agentDebuggerRequested, object: id)
    }
}

struct AIAgentLaunchConfiguration: Equatable {
    let nodeURL: URL
    let agentEntryURL: URL
    let mcpEntryURL: URL
    let webDistURL: URL

    static func resolve(
        bundle: Bundle = .main,
        environment: [String: String] = ProcessInfo.processInfo.environment,
        currentDirectoryURL: URL = URL(fileURLWithPath: FileManager.default.currentDirectoryPath)
    ) throws -> Self {
        let manager = FileManager.default
        let resources = bundle.resourceURL
        let developmentRoot: URL? = bundle.bundleURL.pathExtension == "app"
            ? bundle.bundleURL.deletingLastPathComponent().deletingLastPathComponent()
            : nil

        func firstFile(_ candidates: [URL?], executable: Bool = false) -> URL? {
            candidates.compactMap { $0 }.first {
                executable ? manager.isExecutableFile(atPath: $0.path) : manager.fileExists(atPath: $0.path)
            }
        }
        func environmentURL(_ name: String) -> URL? {
            environment[name].flatMap { $0.isEmpty ? nil : URL(fileURLWithPath: $0) }
        }
        func toolURL(root: URL, _ path: String) -> URL {
            root.appendingPathComponent("tools", isDirectory: true).appendingPathComponent(path)
        }

        let bundledRoot = resources?.appendingPathComponent("AIAgent", isDirectory: true)
        let roots = [developmentRoot, currentDirectoryURL]
        let agentEntry = firstFile(
            [environmentURL("MAC50G_AGENT_ENTRY"), bundledRoot?.appendingPathComponent("mac50g-agent/dist/src/index.js")]
                + roots.map { $0.map { toolURL(root: $0, "packages/mac50g-agent/dist/src/index.js") } }
        )
        let mcpEntry = firstFile(
            [environmentURL("MAC50G_MCP_ENTRY"), bundledRoot?.appendingPathComponent("mac50g-mcp/dist/src/index.js")]
                + roots.map { $0.map { toolURL(root: $0, "packages/mac50g-mcp/dist/src/index.js") } }
        )
        let webDist = firstFile(
            [
                environmentURL("MAC50G_WEB_DIST"),
                resources?.appendingPathComponent("AIAssistant/web/dist", isDirectory: true),
                bundledRoot?.appendingPathComponent("mac50g-web/dist", isDirectory: true),
            ] + roots.map { $0.map { toolURL(root: $0, "ai-assistant/web/dist") } }
        )

        var nodeCandidates: [URL?] = [
            environmentURL("MAC50G_NODE"),
            bundledRoot?.appendingPathComponent("node"),
        ]
        if let path = environment["PATH"] {
            nodeCandidates += path.split(separator: ":").map {
                URL(fileURLWithPath: String($0)).appendingPathComponent("node")
            }
        }
        nodeCandidates += [
            URL(fileURLWithPath: "/opt/homebrew/bin/node"),
            URL(fileURLWithPath: "/usr/local/bin/node"),
            URL(fileURLWithPath: "/usr/bin/node"),
        ]

        guard let node = firstFile(nodeCandidates, executable: true) else {
            throw AIAgentSidecarError.missingComponent("Node.js 20+")
        }
        guard let agentEntry else {
            throw AIAgentSidecarError.missingComponent("mac50g-agent build")
        }
        guard let mcpEntry else {
            throw AIAgentSidecarError.missingComponent("mac50g-mcp build")
        }
        guard let webDist else {
            throw AIAgentSidecarError.missingComponent("mac50g-web build")
        }
        return Self(nodeURL: node, agentEntryURL: agentEntry, mcpEntryURL: mcpEntry, webDistURL: webDist)
    }

    static func serverURL(from outputLine: String) -> URL? {
        let prefix = "MAC50G_AGENT_URL="
        guard outputLine.hasPrefix(prefix) else { return nil }
        let value = String(outputLine.dropFirst(prefix.count))
        guard let url = URL(string: value), url.scheme == "http", url.host == "127.0.0.1",
              let port = url.port, (1...65535).contains(port), url.user == nil, url.password == nil,
              url.query == nil, url.fragment == nil else { return nil }
        return url
    }
}

enum AIAgentSidecarError: LocalizedError, Equatable {
    case missingComponent(String)
    case launchFailed(String)
    case exited(Int32, String)
    case startupTimedOut

    var errorDescription: String? {
        switch self {
        case .missingComponent(let name):
            return L10n.app("assistant.missing", name)
        case .launchFailed:
            return L10n.app("assistant.launchFailed")
        case .exited(let status, _):
            return L10n.app("assistant.exited", status)
        case .startupTimedOut:
            return L10n.app("assistant.timeout")
        }
    }
}

private final class SidecarLineBuffer: @unchecked Sendable {
    private let lock = NSLock()
    private var data = Data()

    func append(_ incoming: Data) -> [String] {
        lock.lock()
        defer { lock.unlock() }
        data.append(incoming)
        var lines: [String] = []
        while let newline = data.firstIndex(of: 0x0A) {
            let line = data[..<newline]
            data.removeSubrange(...newline)
            lines.append(String(decoding: line, as: UTF8.self))
        }
        return lines
    }
}

@MainActor
final class AIAgentSidecar: @unchecked Sendable {
    private var process: Process?
    private var outputPipe: Pipe?
    private var errorPipe: Pipe?
    private var inputPipe: Pipe?
    private var sandboxLink: AgentSandboxLink?
    var sandboxDevice: (any AgentSandboxDevice)?
    var taskControl = false
    var documentID: UUID?
    private var startupWorkItem: DispatchWorkItem?
    private var lastErrorOutput = ""
    private var generation = 0
    private(set) var serverURL: URL?
    private(set) var windowToken: UUID?
    var onReady: ((URL) -> Void)?
    var onFailure: ((Error) -> Void)?

    func start(controlSocketPath: String) {
        if let serverURL {
            onReady?(serverURL)
            return
        }
        guard process == nil else { return }
        generation += 1
        let runGeneration = generation
        do {
            let configuration = try AIAgentLaunchConfiguration.resolve()
            let task = Process()
            let output = Pipe()
            let errors = Pipe()
            let lines = SidecarLineBuffer()
            let errorLines = SidecarLineBuffer()
            task.executableURL = configuration.nodeURL
            task.arguments = [
                configuration.agentEntryURL.path,
                "--web", "--port", "0",
                "--socket", controlSocketPath,
                "--server", configuration.mcpEntryURL.path,
            ]
            // Each sidecar owns one window. Never put its private credential in the handshake URL.
            let token = UUID()
            windowToken = token
            let secret = token.uuidString.lowercased()
            lastErrorOutput = ""
            var environment = ProcessInfo.processInfo.environment
            environment["MAC50G_WINDOW_TOKEN"] = secret
            environment["MAC50G_WEB_DIST"] = configuration.webDistURL.path
            environment["MAC50G_PARENT_PIPE"] = "1"
            environment.removeValue(forKey: "MAC50G_SANDBOX_MCP")
            environment["MAC50G_TASK_CONTROL"] = taskControl && sandboxDevice != nil ? "1" : nil
            environment["MAC50G_DOCUMENT_ID"] = documentID?.uuidString.lowercased()
            if let sandboxDevice {
                sandboxLink = try AgentSandboxLink(device: sandboxDevice, process: task)
                environment["MAC50G_SANDBOX_MCP"] = "1"
            } else {
                let input = Pipe()
                task.standardInput = input
                inputPipe = input
            }
            // A duplicate of the child endpoint here would keep its peer alive after a crash.
            defer { try? (task.standardInput as? FileHandle)?.close() }
            task.environment = environment
            task.standardOutput = output
            task.standardError = errors
            output.fileHandleForReading.readabilityHandler = { [weak self] handle in
                for line in lines.append(handle.availableData) {
                    guard let url = AIAgentLaunchConfiguration.serverURL(from: line) else { continue }
                    Task { @MainActor [weak self] in
                        self?.didBecomeReady(url, generation: runGeneration)
                    }
                }
            }
            errors.fileHandleForReading.readabilityHandler = { [weak self] handle in
                let joined = errorLines.append(handle.availableData).joined(separator: "\n")
                guard !joined.isEmpty else { return }
                let redacted = joined.replacingOccurrences(of: secret, with: "[redacted]", options: .caseInsensitive)
                Task { @MainActor [weak self] in
                    guard self?.generation == runGeneration else { return }
                    self?.lastErrorOutput = redacted
                }
            }
            task.terminationHandler = { [weak self] task in
                Task { @MainActor [weak self] in
                    self?.didTerminate(status: task.terminationStatus, generation: runGeneration)
                }
            }
            try task.run()
            process = task
            outputPipe = output
            errorPipe = errors
            let timeout = DispatchWorkItem { [weak self] in
                guard let self, self.generation == runGeneration, self.serverURL == nil else { return }
                self.stop()
                self.onFailure?(AIAgentSidecarError.startupTimedOut)
            }
            startupWorkItem = timeout
            DispatchQueue.main.asyncAfter(deadline: .now() + 10, execute: timeout)
        } catch {
            stop()
            onFailure?(error is AIAgentSidecarError ? error : AIAgentSidecarError.launchFailed(error.localizedDescription))
        }
    }

    func cancelSandbox() { sandboxLink?.cancel() }

    func retireAfterReply(_ completion: @escaping () -> Void) {
        guard let sandboxLink else { completion(); return }
        sandboxLink.retireAfterReply(completion)
    }

    func stop() {
        generation += 1
        sandboxLink?.stop()
        sandboxLink = nil
        startupWorkItem?.cancel()
        startupWorkItem = nil
        outputPipe?.fileHandleForReading.readabilityHandler = nil
        errorPipe?.fileHandleForReading.readabilityHandler = nil
        try? inputPipe?.fileHandleForWriting.close()
        if process?.isRunning == true { process?.terminate() }
        process = nil
        outputPipe = nil
        errorPipe = nil
        inputPipe = nil
        serverURL = nil
        windowToken = nil
    }

    private func didBecomeReady(_ url: URL, generation: Int) {
        guard self.generation == generation, process?.isRunning == true, serverURL == nil else { return }
        startupWorkItem?.cancel()
        startupWorkItem = nil
        serverURL = url
        onReady?(url)
    }

    private func didTerminate(status: Int32, generation: Int) {
        guard self.generation == generation else { return }
        sandboxLink?.stop()
        sandboxLink = nil
        let wasReady = serverURL != nil
        process = nil
        serverURL = nil
        windowToken = nil
        startupWorkItem?.cancel()
        startupWorkItem = nil
        guard status != 0 || wasReady else { return }
        onFailure?(AIAgentSidecarError.exited(status, lastErrorOutput))
    }
}

@MainActor
package final class AIAssistantViewController: NSViewController, WKNavigationDelegate {
    private let sidecar = AIAgentSidecar()
    private let controlSocketPath: String
    private let webView: WKWebView
    private let credentialHandler: AICredentialScriptHandler
    private let settingsHandler: AIAssistantSettingsScriptHandler
    private let debuggerHandler = AIDebuggerScriptHandler()
    private let statusLabel = NSTextField(labelWithString: L10n.app("assistant.starting"))
    private let progress = NSProgressIndicator()
    private let retryButton = NSButton(title: L10n.app("assistant.retry"), target: nil, action: nil)
    private let statusContainer = NSStackView()
    private var allowedOrigin: String?
    private var lastError: Error?

    package init(controlSocketPath: String, sandboxDevice: (any AgentSandboxDevice)? = nil,
                 taskControl: Bool = false, documentID: UUID? = nil) {
        self.controlSocketPath = controlSocketPath
        sidecar.sandboxDevice = sandboxDevice
        sidecar.taskControl = taskControl
        sidecar.documentID = documentID
        credentialHandler = AICredentialScriptHandler()
        settingsHandler = AIAssistantSettingsScriptHandler()
        let webConfiguration = WKWebViewConfiguration()
        Self.installBridge(in: webConfiguration.userContentController)
        webConfiguration.userContentController.addScriptMessageHandler(
            credentialHandler,
            contentWorld: .page,
            name: AICredentialScriptHandler.messageName
        )
        webConfiguration.userContentController.addScriptMessageHandler(
            settingsHandler,
            contentWorld: .page,
            name: AIAssistantSettingsScriptHandler.messageName
        )
        webConfiguration.userContentController.add(
            debuggerHandler, contentWorld: .page, name: AIDebuggerScriptHandler.messageName
        )
        webView = WKWebView(frame: .zero, configuration: webConfiguration)
        super.init(nibName: nil, bundle: nil)
        view = NSView(frame: NSRect(x: 0, y: 0, width: 420, height: 680))
        title = L10n.app("assistant.title")
        configureContent()
        NotificationCenter.default.addObserver(self, selector: #selector(languageChanged),
                                               name: L10n.didChange, object: nil)
        sidecar.onReady = { [weak self] url in self?.load(url) }
        sidecar.onFailure = { [weak self] error in self?.show(error: error) }
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { fatalError("init(coder:) is not supported") }

    package func startIfNeeded() {
        if sidecar.serverURL == nil {
            showStarting()
            sidecar.start(controlSocketPath: controlSocketPath)
        }
    }

    static func installBridge(in controller: WKUserContentController, server: URL? = nil, token: UUID? = nil) {
        // At document start, check the final page origin too. About pages and other loopback ports
        // must never receive the token even when they share this user content controller.
        var authentication = ""
        if let server, let origin = origin(of: server), let token {
            authentication = """
            if (window.top === window && location.protocol === 'http:' && location.origin === '\(origin)') {
              Object.defineProperty(window, 'mac50gWindowToken', { value: '\(token.uuidString.lowercased())' });
            }
            """
        }
        let script = WKUserScript(
            source: """
            \(authentication)
            document.documentElement.classList.add('dark', 'graphite');
            window.mac50gLanguage = '\(L10n.language)';
            window.mac50gShowRun = runId => window.webkit.messageHandlers.mac50gShowRun.postMessage(runId);
            window.mac50gCredentials = {
              read(provider) {
                return window.webkit.messageHandlers.mac50gCredentials.postMessage({ operation: 'read', provider });
              },
              write(provider, value) {
                return window.webkit.messageHandlers.mac50gCredentials.postMessage({ operation: 'write', provider, value });
              }
            };
            window.mac50gSettings = {
              read() {
                return window.webkit.messageHandlers.mac50gSettings.postMessage({ operation: 'read' });
              },
              write(value) {
                return window.webkit.messageHandlers.mac50gSettings.postMessage({ operation: 'write', value });
              }
            };
            """,
            injectionTime: .atDocumentStart,
            forMainFrameOnly: true
        )
        controller.removeAllUserScripts()
        controller.addUserScript(script)
    }


    @objc private func languageChanged() {
        title = L10n.app("assistant.title")
        retryButton.title = L10n.app("assistant.retry")
        if let lastError {
            show(error: lastError)
        } else {
            statusLabel.stringValue = L10n.app("assistant.starting")
        }
        // Reloads use the new language. Notify open pages by event so they keep drafts and in-flight requests.
        installCurrentBridge()
        updatePageLanguage()
    }

    private func installCurrentBridge() {
        Self.installBridge(in: webView.configuration.userContentController,
                           server: allowedOrigin == nil ? nil : sidecar.serverURL, token: sidecar.windowToken)
    }

    private func revokeBridge() {
        allowedOrigin = nil
        debuggerHandler.allowedPort = nil
        credentialHandler.allowedOrigin = nil
        settingsHandler.allowedOrigin = nil
        installCurrentBridge()
    }

    private func updatePageLanguage() {
        webView.evaluateJavaScript("""
            window.mac50gLanguage = '\(L10n.language)';
            window.dispatchEvent(new Event('mac50g-language'));
            """)
    }

    package func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        // Catch changes made between navigation start and Vue mounting.
        updatePageLanguage()
    }

    package func cancelTask() {
        sidecar.cancelSandbox()
        webView.evaluateJavaScript("window.dispatchEvent(new Event('mac50g-cancel'))")
    }

    package func takeOver() {
        sidecar.cancelSandbox()
        webView.evaluateJavaScript("window.dispatchEvent(new Event('mac50g-takeover'))")
    }

    package func switchDocument(to id: UUID) {
        guard sidecar.documentID != id else { return }
        // Save As keeps the ROM running but creates a new conversation owner.
        webView.stopLoading()
        revokeBridge()
        sidecar.stop()
        sidecar.documentID = id
        startIfNeeded()
    }

    package func finishDocumentHandoff() {
        // Retain the detached view until its last reply is recorded, or until the bounded drain expires.
        sidecar.retireAfterReply { self.stop() }
    }

    package func stop() {
        revokeBridge()
        webView.stopLoading()
        webView.configuration.userContentController.removeScriptMessageHandler(
            forName: AICredentialScriptHandler.messageName,
            contentWorld: .page
        )
        webView.configuration.userContentController.removeScriptMessageHandler(
            forName: AIAssistantSettingsScriptHandler.messageName,
            contentWorld: .page
        )
        webView.configuration.userContentController.removeScriptMessageHandler(
            forName: AIDebuggerScriptHandler.messageName, contentWorld: .page
        )
        sidecar.stop()
    }

    private func configureContent() {
        let contentView = view
        statusLabel.lineBreakMode = .byWordWrapping
        statusLabel.maximumNumberOfLines = 0
        // Let the graphite workspace show through during loading and elastic scrolling.
        webView.underPageBackgroundColor = .clear
        webView.navigationDelegate = self
        webView.translatesAutoresizingMaskIntoConstraints = false
        statusContainer.orientation = .vertical
        statusContainer.alignment = .centerX
        statusContainer.spacing = 14
        statusContainer.translatesAutoresizingMaskIntoConstraints = false
        progress.style = .spinning
        progress.controlSize = .regular
        retryButton.target = self
        retryButton.action = #selector(retry(_:))
        statusContainer.addArrangedSubview(progress)
        statusContainer.addArrangedSubview(statusLabel)
        statusContainer.addArrangedSubview(retryButton)
        contentView.addSubview(webView)
        contentView.addSubview(statusContainer)
        NSLayoutConstraint.activate([
            webView.leadingAnchor.constraint(equalTo: contentView.leadingAnchor),
            webView.trailingAnchor.constraint(equalTo: contentView.trailingAnchor),
            webView.topAnchor.constraint(equalTo: contentView.topAnchor),
            webView.bottomAnchor.constraint(equalTo: contentView.bottomAnchor),
            statusContainer.centerXAnchor.constraint(equalTo: contentView.centerXAnchor),
            statusContainer.centerYAnchor.constraint(equalTo: contentView.centerYAnchor),
            statusLabel.widthAnchor.constraint(lessThanOrEqualTo: contentView.widthAnchor, constant: -48),
        ])
        showStarting()
    }

    private func showStarting() {
        lastError = nil
        statusLabel.toolTip = nil
        webView.isHidden = true
        statusContainer.isHidden = false
        statusLabel.stringValue = L10n.app("assistant.starting")
        retryButton.isHidden = true
        progress.isHidden = false
        progress.startAnimation(nil)
    }

    private func load(_ url: URL) {
        allowedOrigin = Self.origin(of: url)
        credentialHandler.allowedOrigin = allowedOrigin
        settingsHandler.allowedOrigin = allowedOrigin
        debuggerHandler.allowedPort = url.port
        installCurrentBridge()
        webView.load(URLRequest(url: url))
        webView.isHidden = false
        statusContainer.isHidden = true
        progress.stopAnimation(nil)
    }

    private func show(error: Error) {
        revokeBridge()
        webView.isHidden = true
        statusContainer.isHidden = false
        progress.stopAnimation(nil)
        progress.isHidden = true
        lastError = error
        statusLabel.stringValue = (error as? AIAgentSidecarError)?.errorDescription ?? L10n.app("assistant.pageFailed")
        switch error {
        case AIAgentSidecarError.launchFailed(let detail), AIAgentSidecarError.exited(_, let detail):
            statusLabel.toolTip = detail
        default:
            statusLabel.toolTip = error.localizedDescription
        }
        retryButton.isHidden = false
    }

    @objc private func retry(_ sender: Any?) {
        sidecar.stop()
        showStarting()
        sidecar.start(controlSocketPath: controlSocketPath)
    }

    package func webView(
        _ webView: WKWebView,
        didFailProvisionalNavigation navigation: WKNavigation!,
        withError error: Error
    ) {
        show(error: error)
    }

    package func webView(
        _ webView: WKWebView,
        decidePolicyFor navigationAction: WKNavigationAction,
        decisionHandler: @escaping @MainActor @Sendable (WKNavigationActionPolicy) -> Void
    ) {
        guard let url = navigationAction.request.url else {
            decisionHandler(.cancel)
            return
        }
        let allowed = url.scheme == "about" || (allowedOrigin != nil && Self.origin(of: url) == allowedOrigin)
        decisionHandler(allowed ? .allow : .cancel)
    }

    private static func origin(of url: URL) -> String? {
        guard url.scheme == "http", url.host == "127.0.0.1", let port = url.port,
              (1...65535).contains(port), url.user == nil, url.password == nil else { return nil }
        return port == 80 ? "http://127.0.0.1" : "http://127.0.0.1:\(port)"
    }
}
