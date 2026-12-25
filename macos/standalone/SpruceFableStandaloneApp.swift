import AppKit
import Darwin
import Foundation
import WebKit

private struct BundledServerHealth: Decodable {
  let ok: Bool
  let standalone: Bool
  let pid: Int32

  static func matches(_ data: Data?, childPID: Int32) -> Bool {
    guard let data, let health = try? JSONDecoder().decode(Self.self, from: data) else { return false }
    return health.ok && health.standalone && health.pid == childPID
  }
}

private enum LocalPortFinder {
  static func isPortAvailable(_ port: UInt16) -> Bool {
    let fd = socket(AF_INET, SOCK_STREAM, 0)
    guard fd >= 0 else { return false }
    defer { close(fd) }

    var addr = sockaddr_in()
    addr.sin_len = UInt8(MemoryLayout<sockaddr_in>.size)
    addr.sin_family = sa_family_t(AF_INET)
    addr.sin_port = port.bigEndian
    addr.sin_addr = in_addr(s_addr: inet_addr("127.0.0.1"))

    let bindResult = withUnsafePointer(to: &addr) { ptr -> Int32 in
      ptr.withMemoryRebound(to: sockaddr.self, capacity: 1) { sockPtr in
        Darwin.bind(fd, sockPtr, socklen_t(MemoryLayout<sockaddr_in>.size))
      }
    }
    return bindResult == 0
  }

  static func pickAvailablePort(preferred: UInt16) -> (port: UInt16, preferredWasBusy: Bool) {
    if isPortAvailable(preferred) {
      return (preferred, false)
    }
    let start: UInt16 = preferred < 65000 ? preferred + 1 : 47320
    let end: UInt16 = min(65000, start + 80)
    for candidate in start...end {
      if isPortAvailable(candidate) {
        return (candidate, true)
      }
    }
    // Fallback: ask kernel for an ephemeral loopback port
    let fd = socket(AF_INET, SOCK_STREAM, 0)
    if fd >= 0 {
      defer { close(fd) }
      var addr = sockaddr_in()
      addr.sin_len = UInt8(MemoryLayout<sockaddr_in>.size)
      addr.sin_family = sa_family_t(AF_INET)
      addr.sin_port = 0
      addr.sin_addr = in_addr(s_addr: inet_addr("127.0.0.1"))
      let ok = withUnsafePointer(to: &addr) { ptr -> Int32 in
        ptr.withMemoryRebound(to: sockaddr.self, capacity: 1) { sockPtr in
          Darwin.bind(fd, sockPtr, socklen_t(MemoryLayout<sockaddr_in>.size))
        }
      }
      if ok == 0 {
        var boundAddr = sockaddr_in()
        var len = socklen_t(MemoryLayout<sockaddr_in>.size)
        let got = withUnsafeMutablePointer(to: &boundAddr) { ptr -> Int32 in
          ptr.withMemoryRebound(to: sockaddr.self, capacity: 1) { sockPtr in
            getsockname(fd, sockPtr, &len)
          }
        }
        if got == 0 {
          let assigned = UInt16(bigEndian: boundAddr.sin_port)
          if assigned > 0 {
            return (assigned, true)
          }
        }
      }
    }
    return (preferred, true)
  }
}

private enum ShellPathResolver {
  static func resolveEnrichedPath(bundledRuntimeDir: String?) -> String {
    let home = FileManager.default.homeDirectoryForCurrentUser.path
    var ordered: [String] = []
    var seen = Set<String>()

    func appendDir(_ raw: String) {
      let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
      guard !trimmed.isEmpty else { return }
      if seen.insert(trimmed).inserted {
        ordered.append(trimmed)
      }
    }

    // Read the user's login-shell PATH with a strict timeout so a slow shell profile never stalls app launch
    if let loginPath = queryLoginShellPath(timeoutSeconds: 1.5) {
      for part in loginPath.split(separator: ":") {
        appendDir(String(part))
      }
    }

    // Well-known macOS developer CLI locations (agy, codex, ffmpeg, git, node, bun, cargo, go)
    let standardCandidates = [
      "\(home)/.local/bin",
      "\(home)/.antigravity/antigravity/bin",
      "/Applications/Antigravity.app/Contents/Resources/app/bin",
      "/opt/homebrew/bin",
      "/opt/homebrew/sbin",
      "/usr/local/bin",
      "/usr/local/sbin",
      "\(home)/.bun/bin",
      "\(home)/.cargo/bin",
      "\(home)/.npm-global/bin",
      "\(home)/go/bin",
    ]
    for dir in standardCandidates {
      appendDir(dir)
    }

    // Add newest nvm node bin if present
    let nvmVersionsDir = "\(home)/.nvm/versions/node"
    if let entries = try? FileManager.default.contentsOfDirectory(atPath: nvmVersionsDir) {
      for version in entries.sorted().reversed() {
        let binDir = "\(nvmVersionsDir)/\(version)/bin"
        if FileManager.default.fileExists(atPath: binDir) {
          appendDir(binDir)
          break
        }
      }
    }

    // Existing process PATH
    if let currentPath = ProcessInfo.processInfo.environment["PATH"] {
      for part in currentPath.split(separator: ":") {
        appendDir(String(part))
      }
    }

    // Bundled Node runtime as a guaranteed fallback if user does not have Node installed
    if let runtimeDir = bundledRuntimeDir {
      appendDir(runtimeDir)
    }

    for sysDir in ["/usr/bin", "/bin", "/usr/sbin", "/sbin"] {
      appendDir(sysDir)
    }

    return ordered.joined(separator: ":")
  }

  private static func queryLoginShellPath(timeoutSeconds: TimeInterval) -> String? {
    let shell = ProcessInfo.processInfo.environment["SHELL"] ?? "/bin/zsh"
    guard FileManager.default.isExecutableFile(atPath: shell) else { return nil }

    let proc = Process()
    proc.executableURL = URL(fileURLWithPath: shell)
    proc.arguments = ["-lc", "printf '%s' \"$PATH\""]
    var env = ProcessInfo.processInfo.environment
    env["TERM"] = "dumb"
    proc.environment = env

    let outPipe = Pipe()
    proc.standardOutput = outPipe
    proc.standardError = FileHandle.nullDevice
    proc.standardInput = FileHandle.nullDevice

    let done = DispatchSemaphore(value: 0)
    proc.terminationHandler = { _ in done.signal() }

    do {
      try proc.run()
    } catch {
      return nil
    }

    if done.wait(timeout: .now() + timeoutSeconds) == .timedOut {
      proc.terminate()
      return nil
    }

    let data = outPipe.fileHandleForReading.readDataToEndOfFile()
    guard proc.terminationStatus == 0,
          let text = String(data: data, encoding: .utf8)?
            .trimmingCharacters(in: .whitespacesAndNewlines),
          !text.isEmpty else {
      return nil
    }
    return text
  }
}

@MainActor
final class SpruceFableAppDelegate: NSObject, NSApplicationDelegate, NSWindowDelegate, WKUIDelegate, WKNavigationDelegate, WKDownloadDelegate, WKScriptMessageHandler {
  private var window: NSWindow!
  private var webView: WKWebView!
  private var menuBarController: SpruceFableMenuBarController?
  private var serverURL: URL = URL(string: "http://127.0.0.1:4317")!
  private var externalServerURL: URL?
  private var serverProcess: Process?
  private var serverLogHandle: FileHandle?
  private var isQuitting = false
  private enum ServerState { case unavailable, starting, ready }
  private var serverState: ServerState = .unavailable
  private var serverRestartTimestamps: [TimeInterval] = []
  private var activeBootGeneration: Int = 0

  private var zoomFactor: CGFloat = 1.0
  private var lastMouseDownEvent: NSEvent?
  private var mouseDownMonitor: Any?
  private var activeDownloads: [ObjectIdentifier: (download: WKDownload, destination: URL?)] = [:]
  private var recentCrashTimestamps: [TimeInterval] = []

  private static let zoomDefaultsKey = "bldy.zoomFactor"
  private static let appearanceDefaultsKey = "bldy.themeAppearance"
  private static let backgroundHexDefaultsKey = "bldy.themeBackgroundHex"

  private lazy var logFileURL: URL = {
    let logsRoot = FileManager.default.homeDirectoryForCurrentUser
      .appendingPathComponent("Library/Logs/SpruceFable", isDirectory: true)
    try? FileManager.default.createDirectory(at: logsRoot, withIntermediateDirectories: true)
    return logsRoot.appendingPathComponent("server.log")
  }()

  private func resolveExternalServerURL() -> URL? {
    let envUrl = ProcessInfo.processInfo.environment["SPRUCEFABLE_URL"]
      ?? ProcessInfo.processInfo.environment["BLDY_URL"]
    if let raw = envUrl?.trimmingCharacters(in: .whitespacesAndNewlines), !raw.isEmpty {
      let stripped = raw.replacingOccurrences(of: "/+$", with: "", options: .regularExpression)
      if let parsed = URL(string: stripped),
         let scheme = parsed.scheme?.lowercased(),
         scheme == "http" || scheme == "https" {
        return parsed
      }
    }
    return nil
  }

  private func bundledNodeURL() -> URL? {
    let helpersCandidate = Bundle.main.bundleURL.appendingPathComponent("Contents/Helpers/node")
    if FileManager.default.isExecutableFile(atPath: helpersCandidate.path) {
      return helpersCandidate
    }
    if let resCandidate = Bundle.main.resourceURL?.appendingPathComponent("runtime/node"),
       FileManager.default.isExecutableFile(atPath: resCandidate.path) {
      return resCandidate
    }
    return nil
  }

  private var serverResources: URL? {
    #if LOCAL_DEVELOPMENT
    // Only the local development build follows the checkout used to compile it.
    return URL(fileURLWithPath: #filePath).deletingLastPathComponent()
      .deletingLastPathComponent().deletingLastPathComponent()
    #else
    return Bundle.main.resourceURL?.appendingPathComponent("server")
    #endif
  }

  private func bundledServerEntryURL() -> URL? {
    guard let url = serverResources?.appendingPathComponent("dist/server/server/index.js"),
          FileManager.default.fileExists(atPath: url.path) else {
      return nil
    }
    return url
  }

  private func bundledClientDistURL() -> URL? {
    guard let url = serverResources?.appendingPathComponent("dist/client"),
          FileManager.default.fileExists(atPath: url.appendingPathComponent("index.html").path) else {
      return nil
    }
    return url
  }

  func applicationDidFinishLaunching(_ notification: Notification) {
    if let iconURL = Bundle.main.url(forResource: "AppIcon", withExtension: "icns"),
       let freshIcon = NSImage(contentsOf: iconURL) {
      NSApp.applicationIconImage = freshIcon
    }
    let savedZoom = UserDefaults.standard.double(forKey: Self.zoomDefaultsKey)
    if savedZoom >= 0.8 && savedZoom <= 1.5 {
      zoomFactor = CGFloat(savedZoom)
    }
    let savedAppearance = UserDefaults.standard.string(forKey: Self.appearanceDefaultsKey) ?? "dark"
    NSApp.appearance = NSAppearance(named: savedAppearance == "light" ? .aqua : .darkAqua)

    externalServerURL = resolveExternalServerURL()
    if let ext = externalServerURL {
      serverURL = ext
    }

    setupMainMenu()
    setupWindow()
    setupMenuBar()
    mouseDownMonitor = NSEvent.addLocalMonitorForEvents(matching: .leftMouseDown) { [weak self] event in
      if event.window == self?.window {
        self?.lastMouseDownEvent = event
      }
      return event
    }

    if externalServerURL != nil {
      loadApp()
    } else {
      startBundledServerAndLoad()
    }

    NSApp.activate(ignoringOtherApps: true)
  }

  func applicationWillTerminate(_ notification: Notification) {
    isQuitting = true
    menuBarController?.invalidate()
    menuBarController = nil
    if let monitor = mouseDownMonitor {
      NSEvent.removeMonitor(monitor)
      mouseDownMonitor = nil
    }
    stopBundledServerSynchronously()
  }

  func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool {
    return false
  }

  func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows flag: Bool) -> Bool {
    if !flag {
      window.makeKeyAndOrderFront(nil)
    }
    NSApp.activate(ignoringOtherApps: true)
    return true
  }

  // MARK: - Bundled Server Lifecycle

  private func openServerLogHandle() -> FileHandle? {
    let path = logFileURL.path
    if let attrs = try? FileManager.default.attributesOfItem(atPath: path),
       let size = attrs[.size] as? UInt64,
       size > 2 * 1024 * 1024 {
      try? "".write(toFile: path, atomically: true, encoding: .utf8)
    }
    if !FileManager.default.fileExists(atPath: path) {
      FileManager.default.createFile(atPath: path, contents: nil)
    }
    guard let handle = try? FileHandle(forWritingTo: logFileURL) else {
      return nil
    }
    _ = try? handle.seekToEnd()
    let header = "\n=== SpruceFable standalone launch \(ISO8601DateFormatter().string(from: Date())) ===\n"
    if let data = header.data(using: .utf8) {
      try? handle.write(contentsOf: data)
    }
    return handle
  }

  private func stopBundledServerSynchronously() {
    guard let proc = serverProcess else {
      try? serverLogHandle?.close()
      serverLogHandle = nil
      return
    }
    serverProcess = nil
    proc.terminationHandler = nil
    let pid = proc.processIdentifier
    if proc.isRunning {
      proc.terminate()
      let deadline = Date().addingTimeInterval(2.5)
      while proc.isRunning && Date() < deadline {
        Thread.sleep(forTimeInterval: 0.05)
      }
      if proc.isRunning && pid > 1 {
        kill(pid, SIGKILL)
      }
    }
    try? serverLogHandle?.close()
    serverLogHandle = nil
  }

  private func startBundledServerAndLoad() {
    guard let nodeURL = bundledNodeURL(),
          let serverEntryURL = bundledServerEntryURL(),
          let clientDistURL = bundledClientDistURL() else {
      showServerErrorPage(
        title: "SpruceFable server bundle is incomplete",
        detail: "The app is missing its runtime, server, or interface files. Reinstall SpruceFable to restore them."
      )
      return
    }

    stopBundledServerSynchronously()
    serverState = .starting
    activeBootGeneration += 1
    let generation = activeBootGeneration
    showBootSplash()

    let preferredRaw = ProcessInfo.processInfo.environment["SPRUCEFABLE_PORT"]
      ?? ProcessInfo.processInfo.environment["BLDY_PORT"]
    let preferredPort = preferredRaw.flatMap { UInt16($0) }.flatMap { $0 == 0 ? nil : $0 } ?? 47319
    let runtimeDirPath = nodeURL.deletingLastPathComponent().path

    DispatchQueue.global(qos: .userInitiated).async { [weak self] in
      let (chosenPort, preferredWasBusy) = LocalPortFinder.pickAvailablePort(preferred: preferredPort)
      let enrichedPath = ShellPathResolver.resolveEnrichedPath(bundledRuntimeDir: runtimeDirPath)

      DispatchQueue.main.async { [weak self] in
        guard let self = self, !self.isQuitting, self.activeBootGeneration == generation else { return }

        self.serverURL = URL(string: "http://127.0.0.1:\(chosenPort)")!
        let proc = Process()
        proc.executableURL = nodeURL
        proc.arguments = [serverEntryURL.path]
        proc.currentDirectoryURL = FileManager.default.homeDirectoryForCurrentUser

        var env = ProcessInfo.processInfo.environment
        env["NODE_ENV"] = "production"
        env["SPRUCEFABLE_STANDALONE"] = "1"
        env["SPRUCEFABLE_PORT"] = String(chosenPort)
        env["SPRUCEFABLE_PARENT_PID"] = String(ProcessInfo.processInfo.processIdentifier)
        env["PATH"] = enrichedPath
        env["LANG"] = env["LANG"] ?? "en_US.UTF-8"
        env["SPRUCEFABLE_CLIENT_DIST"] = clientDistURL.path
        #if LOCAL_DEVELOPER_MODE
        // The bundled server remains the runtime. Only the optional live UI
        // worker may load from the checkout used to compile this local host.
        env["SPRUCEFABLE_DEVELOPER_ROOT"] = URL(fileURLWithPath: #filePath)
          .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent().path
        #else
        env.removeValue(forKey: "SPRUCEFABLE_DEVELOPER_ROOT")
        #endif
        if preferredWasBusy {
          env["SPRUCEFABLE_SKIP_CRASH_RECOVERY"] = "1"
        }
        proc.environment = env

        let logHandle = self.openServerLogHandle()
        self.serverLogHandle = logHandle
        if let logHandle {
          proc.standardOutput = logHandle
          proc.standardError = logHandle
        } else {
          proc.standardOutput = FileHandle.nullDevice
          proc.standardError = FileHandle.nullDevice
        }
        proc.standardInput = FileHandle.nullDevice

        proc.terminationHandler = { [weak self] terminated in
          let status = terminated.terminationStatus
          DispatchQueue.main.async { [weak self] in
            guard let self = self, !self.isQuitting, self.activeBootGeneration == generation else { return }
            self.handleUnexpectedServerExit(exitCode: status)
          }
        }

        do {
          try proc.run()
          self.serverProcess = proc
          // Enforce the deadline independently of slow or stalled HTTP probes.
          DispatchQueue.main.asyncAfter(deadline: .now() + 15) { [weak self] in
            guard let self, !self.isQuitting, self.activeBootGeneration == generation,
                  self.serverState == .starting else { return }
            self.serverState = .unavailable
            self.showServerErrorPage(
              title: "SpruceFable server timed out starting",
              detail: "The local server wasn't ready within 15 seconds. Restart the server or open the log for details."
            )
          }
          self.pollServerUntilReady(generation: generation)
        } catch {
          self.serverState = .unavailable
          self.showServerErrorPage(
            title: "Could not start SpruceFable local server",
            detail: error.localizedDescription
          )
        }
      }
    }
  }

  private func pollServerUntilReady(generation: Int) {
    guard !isQuitting, serverState == .starting, activeBootGeneration == generation else { return }
    guard let proc = serverProcess, proc.isRunning else {
      serverState = .unavailable
      return
    }
    let childPID = proc.processIdentifier
    let healthURL = serverURL.appendingPathComponent("api/health")
    var req = URLRequest(url: healthURL)
    req.cachePolicy = .reloadIgnoringLocalCacheData
    req.timeoutInterval = 1.0

    URLSession.shared.dataTask(with: req) { [weak self] data, response, error in
      let healthy = error == nil && response?.url == healthURL &&
        (response as? HTTPURLResponse)?.statusCode == 200 &&
        BundledServerHealth.matches(data, childPID: childPID)
      DispatchQueue.main.async { [weak self] in
        guard let self, !self.isQuitting, self.serverState == .starting, self.activeBootGeneration == generation,
              self.serverProcess?.isRunning == true else { return }
        if healthy {
          self.serverState = .ready
          self.loadApp()
          self.menuBarController?.triggerImmediateRefresh()
        } else {
          DispatchQueue.main.asyncAfter(deadline: .now() + 0.12) { [weak self] in
            self?.pollServerUntilReady(generation: generation)
          }
        }
      }
    }.resume()
  }

  private func handleUnexpectedServerExit(exitCode: Int32) {
    serverState = .unavailable
    let now = ProcessInfo.processInfo.systemUptime
    serverRestartTimestamps = serverRestartTimestamps.filter { now - $0 < 60.0 }
    serverRestartTimestamps.append(now)

    if serverRestartTimestamps.count <= 2 {
      let generation = activeBootGeneration
      DispatchQueue.main.asyncAfter(deadline: .now() + 0.8) { [weak self] in
        guard let self, !self.isQuitting, self.activeBootGeneration == generation else { return }
        self.startBundledServerAndLoad()
      }
      return
    }

    showServerErrorPage(
      title: "SpruceFable local server stopped unexpectedly",
      detail: "Exited with status \(exitCode). Use View -> Restart Local Server or check the server log in ~/Library/Logs/SpruceFable/server.log."
    )
  }

  private func showBootSplash() {
    let savedAppearance = UserDefaults.standard.string(forKey: Self.appearanceDefaultsKey) ?? "dark"
    let isLight = savedAppearance == "light"
    let bg = isLight ? "#f7f7f8" : "#111215"
    let fg = isLight ? "#18191d" : "#eceef2"
    let muted = isLight ? "#666b76" : "#8b92a1"
    let ring = isLight ? "rgba(0,0,0,0.12)" : "rgba(255,255,255,0.14)"
    let ringTop = isLight ? "#18191d" : "#eceef2"

    let html = """
    <!doctype html>
    <html>
    <head>
      <meta charset="utf-8" />
      <style>
        html, body {
          height: 100%; margin: 0; background: \(bg); color: \(fg);
          font-family: -apple-system, BlinkMacSystemFont, sans-serif;
          display: flex; align-items: center; justify-content: center;
          user-select: none; -webkit-user-select: none;
        }
        .drag-bar {
          position: fixed; top: 0; left: 0; right: 0; height: 48px;
        }
        .wrap {
          display: flex; flex-direction: column; align-items: center; gap: 14px;
        }
        .spinner {
          width: 24px; height: 24px; border-radius: 50%;
          border: 2px solid \(ring); border-top-color: \(ringTop);
          animation: spin 0.8s linear infinite;
        }
        .title {
          font-size: 14px; font-weight: 600; letter-spacing: -0.01em;
        }
        .sub {
          font-size: 12px; color: \(muted);
        }
        @keyframes spin { to { transform: rotate(360deg); } }
      </style>
    </head>
    <body>
      <div class="drag-bar" onmousedown="if(event.button===0&&window.webkit&&window.webkit.messageHandlers&&window.webkit.messageHandlers.bldyWindow){window.webkit.messageHandlers.bldyWindow.postMessage({action:'drag'});}"></div>
      <div class="wrap">
        <div class="spinner"></div>
        <div class="title">Starting SpruceFable</div>
        <div class="sub">Preparing local workspace engine...</div>
      </div>
    </body>
    </html>
    """
    webView.loadHTMLString(html, baseURL: nil)
  }

  private func showServerErrorPage(title: String, detail: String) {
    let safeTitle = Self.escapeHtml(title)
    let safeDetail = Self.escapeHtml(detail)
    let html = """
    <!doctype html>
    <html>
    <head>
      <meta charset="utf-8" />
      <style>
        html, body {
          height: 100%; margin: 0; background: #111215; color: #eceef2;
          font-family: -apple-system, BlinkMacSystemFont, sans-serif;
          display: flex; align-items: center; justify-content: center;
          user-select: none;
        }
        .drag-bar { position: fixed; top: 0; left: 0; right: 0; height: 48px; }
        .card {
          max-width: 440px; padding: 28px; border-radius: 14px;
          background: #17181c; border: 1px solid rgba(255,255,255,0.09);
          text-align: center;
        }
        h2 { margin: 0 0 8px; font-size: 17px; font-weight: 600; }
        p { margin: 0 0 18px; font-size: 13px; color: #a8aeb9; line-height: 1.5; user-select: text; }
        .actions { display: flex; gap: 10px; justify-content: center; }
        button {
          background: #eceef2; color: #111215; border: 0; border-radius: 8px;
          padding: 8px 16px; font-size: 13px; font-weight: 600; cursor: pointer;
        }
        button.secondary {
          background: rgba(255,255,255,0.08); color: #eceef2;
        }
      </style>
    </head>
    <body>
      <div class="drag-bar" onmousedown="if(event.button===0&&window.webkit&&window.webkit.messageHandlers&&window.webkit.messageHandlers.bldyWindow){window.webkit.messageHandlers.bldyWindow.postMessage({action:'drag'});}"></div>
      <div class="card">
        <h2>\(safeTitle)</h2>
        <p>\(safeDetail)</p>
        <div class="actions">
          <button onclick="window.webkit.messageHandlers.bldyWindow.postMessage({action:'restartServer'})">Restart Server</button>
          <button class="secondary" onclick="window.webkit.messageHandlers.bldyWindow.postMessage({action:'openServerLog'})">Open Log</button>
        </div>
      </div>
    </body>
    </html>
    """
    webView.loadHTMLString(html, baseURL: nil)
  }

  // MARK: - Window & WebView Setup

  private func setupWindow() {
    let rect = NSRect(x: 0, y: 0, width: 1380, height: 880)
    let style: NSWindow.StyleMask = [.titled, .closable, .miniaturizable, .resizable, .fullSizeContentView]

    window = NSWindow(contentRect: rect, styleMask: style, backing: .buffered, defer: false)
    window.isReleasedWhenClosed = false
    window.title = "SpruceFable"
    window.titleVisibility = .hidden
    window.titlebarAppearsTransparent = true
    window.isMovableByWindowBackground = false
    window.minSize = NSSize(width: 960, height: 640)
    let savedBgHex = UserDefaults.standard.string(forKey: Self.backgroundHexDefaultsKey)
    window.backgroundColor = savedBgHex.flatMap(Self.colorFromHex)
      ?? NSColor(srgbRed: 0.051, green: 0.055, blue: 0.067, alpha: 1.0)
    window.delegate = self

    let toolbar = NSToolbar(identifier: "SpruceFableUnifiedToolbar")
    if #unavailable(macOS 15.0) {
      toolbar.showsBaselineSeparator = false
    }
    window.toolbar = toolbar
    window.toolbarStyle = .unifiedCompact

    window.center()
    window.setFrameAutosaveName("SpruceFableDesktopWindow")

    let contentController = WKUserContentController()
    let initialInsetPx = Int(round(84.0 / max(0.8, zoomFactor)))
    let macClassScript = WKUserScript(
      source: "document.documentElement.classList.add('mac-app');document.documentElement.style.setProperty('--mac-traffic-inset','\(initialInsetPx)px');",
      injectionTime: .atDocumentStart,
      forMainFrameOnly: true
    )
    contentController.addUserScript(macClassScript)
    contentController.add(self, name: "bldyWindow")

    let config = WKWebViewConfiguration()
    config.userContentController = contentController
    config.websiteDataStore = .default()
    config.preferences.setValue(true, forKey: "developerExtrasEnabled")
    if #available(macOS 12.3, *) {
      config.preferences.isElementFullscreenEnabled = true
    }
    config.mediaTypesRequiringUserActionForPlayback = []

    webView = WKWebView(frame: window.contentView!.bounds, configuration: config)
    webView.autoresizingMask = [.width, .height]
    webView.uiDelegate = self
    webView.navigationDelegate = self
    webView.pageZoom = zoomFactor
    webView.setValue(false, forKey: "drawsBackground")
    webView.allowsBackForwardNavigationGestures = false

    window.contentView?.addSubview(webView)
    window.makeKeyAndOrderFront(nil)
  }

  private func syncZoomInsetToWeb() {
    let insetPx = Int(round(84.0 / max(0.8, zoomFactor)))
    UserDefaults.standard.set(Double(zoomFactor), forKey: Self.zoomDefaultsKey)
    webView.evaluateJavaScript("document.documentElement.style.setProperty('--mac-traffic-inset','\(insetPx)px');")
  }

  private func loadApp() {
    let request = URLRequest(url: serverURL, cachePolicy: .reloadIgnoringLocalCacheData)
    webView.load(request)
  }

  @objc private func reloadPage() {
    if externalServerURL == nil {
      guard serverState != .starting else { return }
      guard serverState == .ready, serverProcess?.isRunning == true else {
        restartLocalServer()
        return
      }
    }
    if let current = webView.url,
       isTrustedAppOrigin(protocolName: current.scheme, host: current.host, port: current.port ?? 0) {
      webView.reloadFromOrigin()
    } else {
      loadApp()
    }
  }

  @objc private func restartLocalServer() {
    if externalServerURL != nil {
      loadApp()
      return
    }
    serverRestartTimestamps.removeAll()
    startBundledServerAndLoad()
  }

  @objc private func openServerLog() {
    if !FileManager.default.fileExists(atPath: logFileURL.path) {
      FileManager.default.createFile(atPath: logFileURL.path, contents: nil)
    }
    NSWorkspace.shared.open(logFileURL)
  }

  @objc private func zoomIn() {
    zoomFactor = min(1.5, zoomFactor + 0.08)
    webView.pageZoom = zoomFactor
    syncZoomInsetToWeb()
  }

  @objc private func zoomOut() {
    zoomFactor = max(0.8, zoomFactor - 0.08)
    webView.pageZoom = zoomFactor
    syncZoomInsetToWeb()
  }

  @objc private func resetZoom() {
    zoomFactor = 1.0
    webView.pageZoom = 1.0
    syncZoomInsetToWeb()
  }

  @objc private func openSettings() {
    window.makeKeyAndOrderFront(nil)
    webView.evaluateJavaScript("window.dispatchEvent(new CustomEvent('bldy:open-settings'));")
  }

  @objc private func newThread() {
    window.makeKeyAndOrderFront(nil)
    webView.evaluateJavaScript("window.dispatchEvent(new CustomEvent('bldy:new-thread'));")
  }

  @objc private func openCommandPalette() {
    window.makeKeyAndOrderFront(nil)
    webView.evaluateJavaScript("window.dispatchEvent(new CustomEvent('bldy:command-palette'));")
  }

  @objc private func findInThread() {
    window.makeKeyAndOrderFront(nil)
    webView.evaluateJavaScript("window.dispatchEvent(new CustomEvent('bldy:find-in-thread'));")
  }

  @objc private func showMainWindow() {
    window.makeKeyAndOrderFront(nil)
    NSApp.activate(ignoringOtherApps: true)
  }

  private func openThreadInApp(projectId: String, threadId: String) {
    showMainWindow()
    let payload: [String: String] = ["projectId": projectId, "threadId": threadId]
    guard let data = try? JSONSerialization.data(withJSONObject: payload),
          let json = String(data: data, encoding: .utf8) else {
      return
    }
    webView.evaluateJavaScript("window.dispatchEvent(new CustomEvent('bldy:open-thread', { detail: \(json) }));")
  }

  private func openAnalyticsInApp() {
    showMainWindow()
    webView.evaluateJavaScript("window.dispatchEvent(new CustomEvent('bldy:open-analytics'));")
  }

  private func openAutomationsInApp() {
    showMainWindow()
    webView.evaluateJavaScript("window.dispatchEvent(new CustomEvent('bldy:open-automations'));")
  }

  private func setupMenuBar() {
    menuBarController = SpruceFableMenuBarController(
      serverURLProvider: { [weak self] in
        self?.serverURL ?? URL(string: "http://127.0.0.1:47319")!
      },
      actions: MenuBarActions(
        openMainWindow: { [weak self] in self?.showMainWindow() },
        newThread: { [weak self] in
          self?.showMainWindow()
          self?.newThread()
        },
        openThread: { [weak self] projectId, threadId in
          self?.openThreadInApp(projectId: projectId, threadId: threadId)
        },
        openAnalytics: { [weak self] in self?.openAnalyticsInApp() },
        openAutomations: { [weak self] in self?.openAutomationsInApp() },
        openCommandPalette: { [weak self] in
          self?.showMainWindow()
          self?.openCommandPalette()
        },
        openSettings: { [weak self] in
          self?.showMainWindow()
          self?.openSettings()
        },
        quitApp: {
          NSApp.terminate(nil)
        }
      )
    )
  }

  // MARK: - NSWindowDelegate

  // The empty toolbar aligns the traffic lights in windowed mode only.
  private var windowedToolbar: NSToolbar?

  private func restoreWindowedToolbar() {
    if let toolbar = windowedToolbar {
      window.toolbar = toolbar
      windowedToolbar = nil
    }
    webView.evaluateJavaScript("document.documentElement.classList.remove('mac-fullscreen');")
  }

  func windowDidFailToEnterFullScreen(_ window: NSWindow) {
    restoreWindowedToolbar()
  }

  func windowDidFailToExitFullScreen(_ window: NSWindow) {
    webView.evaluateJavaScript("document.documentElement.classList.add('mac-fullscreen');")
  }

  func windowWillEnterFullScreen(_ notification: Notification) {
    if let toolbar = window.toolbar {
      windowedToolbar = toolbar
      window.toolbar = nil
    }
    webView.evaluateJavaScript("document.documentElement.classList.add('mac-fullscreen');")
  }

  func windowDidEnterFullScreen(_ notification: Notification) {
    webView.evaluateJavaScript("document.documentElement.classList.add('mac-fullscreen');")
  }

  func windowWillExitFullScreen(_ notification: Notification) {
    webView.evaluateJavaScript("document.documentElement.classList.remove('mac-fullscreen');")
  }

  func windowDidExitFullScreen(_ notification: Notification) {
    restoreWindowedToolbar()
  }

  // MARK: - JS Bridge

  func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
    let origin = message.frameInfo.securityOrigin
    guard message.frameInfo.isMainFrame,
          message.name == "bldyWindow",
          let body = message.body as? [String: Any],
          let action = body["action"] as? String else {
      return
    }
    let isLocalEmbeddedPage = webView.url == nil || webView.url?.absoluteString == "about:blank"
    let isEmbeddedAllowedAction =
      action == "drag" || action == "restartServer" || action == "openServerLog"
    let isTrustedOrigin =
      isTrustedAppOrigin(protocolName: origin.protocol, host: origin.host, port: origin.port) ||
      (isEmbeddedAllowedAction && origin.host.isEmpty && isLocalEmbeddedPage)
    guard isTrustedOrigin else { return }

    if action == "drag" {
      guard !window.styleMask.contains(.fullScreen) else { return }
      guard (NSEvent.pressedMouseButtons & 1) != 0 else { return }
      let dragEvent: NSEvent?
      if let current = NSApp.currentEvent, current.type == .leftMouseDown {
        dragEvent = current
      } else if let saved = lastMouseDownEvent,
                saved.window == window,
                ProcessInfo.processInfo.systemUptime - saved.timestamp < 0.75 {
        dragEvent = saved
      } else {
        dragEvent = nil
      }
      if let event = dragEvent {
        window.performDrag(with: event)
      }
    } else if action == "restartServer" {
      restartLocalServer()
    } else if action == "openServerLog" {
      openServerLog()
    } else if action == "zoom" {
      let dblAction = UserDefaults.standard.string(forKey: "AppleActionOnDoubleClick") ?? "Maximize"
      if dblAction == "Minimize" {
        window.performMiniaturize(nil)
      } else if dblAction != "None" {
        window.performZoom(nil)
      }
    } else if action == "theme" {
      if let appearance = body["appearance"] as? String {
        UserDefaults.standard.set(appearance, forKey: Self.appearanceDefaultsKey)
        NSApp.appearance = NSAppearance(named: appearance == "light" ? .aqua : .darkAqua)
      }
      if let hex = body["backgroundHex"] as? String, let color = Self.colorFromHex(hex) {
        UserDefaults.standard.set(hex, forKey: Self.backgroundHexDefaultsKey)
        window.backgroundColor = color
      }
    } else if action == "badge" {
      let rawBadge: String
      if let rawLabel = body["label"] as? String {
        rawBadge = rawLabel.trimmingCharacters(in: .whitespacesAndNewlines)
      } else if let countNum = body["count"] as? NSNumber, countNum.intValue > 0 {
        rawBadge = String(countNum.intValue)
      } else {
        rawBadge = ""
      }
      let label = String(rawBadge.prefix(12))
      NSApp.dockTile.badgeLabel = label.isEmpty ? nil : label
      if let attention = body["attention"] as? Bool, attention, !NSApp.isActive {
        NSApp.requestUserAttention(.informationalRequest)
      }
    } else if action == "haptic" {
      let style = (body["style"] as? String) ?? "alignment"
      let pattern: NSHapticFeedbackManager.FeedbackPattern
      switch style {
      case "levelChange":
        pattern = .levelChange
      case "generic":
        pattern = .generic
      default:
        pattern = .alignment
      }
      NSHapticFeedbackManager.defaultPerformer.perform(pattern, performanceTime: .now)
      if let doublePulse = body["doublePulse"] as? Bool, doublePulse {
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.055) {
          NSHapticFeedbackManager.defaultPerformer.perform(.levelChange, performanceTime: .now)
        }
      }
    }
  }

  private static func colorFromHex(_ raw: String) -> NSColor? {
    let cleaned = raw.trimmingCharacters(in: .whitespacesAndNewlines).replacingOccurrences(of: "#", with: "")
    guard cleaned.count == 6, let value = UInt64(cleaned, radix: 16) else {
      return nil
    }
    let r = CGFloat((value >> 16) & 0xFF) / 255.0
    let g = CGFloat((value >> 8) & 0xFF) / 255.0
    let b = CGFloat(value & 0xFF) / 255.0
    return NSColor(srgbRed: r, green: g, blue: b, alpha: 1.0)
  }

  private func setupMainMenu() {
    let mainMenu = NSMenu()

    let appItem = NSMenuItem()
    mainMenu.addItem(appItem)
    let appMenu = NSMenu()
    appMenu.addItem(withTitle: "About SpruceFable", action: #selector(NSApplication.orderFrontStandardAboutPanel(_:)), keyEquivalent: "")
    appMenu.addItem(.separator())
    appMenu.addItem(withTitle: "Settings...", action: #selector(openSettings), keyEquivalent: ",")
    appMenu.addItem(.separator())
    appMenu.addItem(withTitle: "Hide SpruceFable", action: #selector(NSApplication.hide(_:)), keyEquivalent: "h")
    let hideOthers = appMenu.addItem(withTitle: "Hide Others", action: #selector(NSApplication.hideOtherApplications(_:)), keyEquivalent: "h")
    hideOthers.keyEquivalentModifierMask = [.command, .option]
    appMenu.addItem(withTitle: "Show All", action: #selector(NSApplication.unhideAllApplications(_:)), keyEquivalent: "")
    appMenu.addItem(.separator())
    appMenu.addItem(withTitle: "Quit SpruceFable", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")
    appItem.submenu = appMenu

    let fileItem = NSMenuItem()
    mainMenu.addItem(fileItem)
    let fileMenu = NSMenu(title: "File")
    fileMenu.addItem(withTitle: "New Thread", action: #selector(newThread), keyEquivalent: "n")
    fileItem.submenu = fileMenu

    let editItem = NSMenuItem()
    mainMenu.addItem(editItem)
    let editMenu = NSMenu(title: "Edit")
    editMenu.addItem(withTitle: "Undo", action: Selector(("undo:")), keyEquivalent: "z")
    let redo = editMenu.addItem(withTitle: "Redo", action: Selector(("redo:")), keyEquivalent: "Z")
    redo.keyEquivalentModifierMask = [.command, .shift]
    editMenu.addItem(.separator())
    editMenu.addItem(withTitle: "Cut", action: #selector(NSText.cut(_:)), keyEquivalent: "x")
    editMenu.addItem(withTitle: "Copy", action: #selector(NSText.copy(_:)), keyEquivalent: "c")
    editMenu.addItem(withTitle: "Paste", action: #selector(NSText.paste(_:)), keyEquivalent: "v")
    editMenu.addItem(withTitle: "Select All", action: #selector(NSText.selectAll(_:)), keyEquivalent: "a")
    editMenu.addItem(.separator())
    editMenu.addItem(withTitle: "Find in Thread...", action: #selector(findInThread), keyEquivalent: "f")
    editItem.submenu = editMenu

    let viewItem = NSMenuItem()
    mainMenu.addItem(viewItem)
    let viewMenu = NSMenu(title: "View")
    viewMenu.addItem(withTitle: "Command Palette...", action: #selector(openCommandPalette), keyEquivalent: "k")
    viewMenu.addItem(.separator())
    viewMenu.addItem(withTitle: "Reload", action: #selector(reloadPage), keyEquivalent: "r")
    viewMenu.addItem(withTitle: "Restart Local Server", action: #selector(restartLocalServer), keyEquivalent: "")
    viewMenu.addItem(withTitle: "Open Server Log", action: #selector(openServerLog), keyEquivalent: "")
    viewMenu.addItem(.separator())
    viewMenu.addItem(withTitle: "Actual Size", action: #selector(resetZoom), keyEquivalent: "0")
    viewMenu.addItem(withTitle: "Zoom In", action: #selector(zoomIn), keyEquivalent: "=")
    viewMenu.addItem(withTitle: "Zoom Out", action: #selector(zoomOut), keyEquivalent: "-")
    viewMenu.addItem(.separator())
    let fullScreen = viewMenu.addItem(withTitle: "Toggle Full Screen", action: #selector(NSWindow.toggleFullScreen(_:)), keyEquivalent: "f")
    fullScreen.keyEquivalentModifierMask = [.command, .control]
    viewItem.submenu = viewMenu

    let windowItem = NSMenuItem()
    mainMenu.addItem(windowItem)
    let windowMenu = NSMenu(title: "Window")
    windowMenu.addItem(withTitle: "Show SpruceFable", action: #selector(showMainWindow), keyEquivalent: "")
    windowMenu.addItem(.separator())
    windowMenu.addItem(withTitle: "Minimize", action: #selector(NSWindow.performMiniaturize(_:)), keyEquivalent: "m")
    windowMenu.addItem(withTitle: "Zoom", action: #selector(NSWindow.performZoom(_:)), keyEquivalent: "")
    windowMenu.addItem(withTitle: "Close Window", action: #selector(NSWindow.performClose(_:)), keyEquivalent: "w")
    windowItem.submenu = windowMenu

    NSApp.mainMenu = mainMenu
    NSApp.windowsMenu = windowMenu
  }

  // MARK: - WKUIDelegate & Origin Checks

  private func isTrustedAppHost(_ host: String?) -> Bool {
    guard let rawHost = host?.lowercased() else { return false }
    let normalized = rawHost.trimmingCharacters(in: CharacterSet(charactersIn: "[]"))
    if normalized == "127.0.0.1" || normalized == "localhost" || normalized == "::1" {
      return true
    }
    if let configuredHost = serverURL.host?.lowercased().trimmingCharacters(in: CharacterSet(charactersIn: "[]")),
       normalized == configuredHost {
      return true
    }
    return false
  }

  private func isTrustedAppOrigin(protocolName: String?, host: String?, port: Int) -> Bool {
    guard isTrustedAppHost(host) else { return false }
    let expectedScheme = (serverURL.scheme ?? "http").lowercased()
    let actualScheme = (protocolName ?? "").lowercased()
    guard actualScheme == expectedScheme else { return false }
    let defaultPort = expectedScheme == "https" ? 443 : 80
    let expectedPort = serverURL.port ?? defaultPort
    let actualPort = port == 0 ? defaultPort : port
    return actualPort == expectedPort
  }

  func webView(
    _ webView: WKWebView,
    requestMediaCapturePermissionFor origin: WKSecurityOrigin,
    initiatedByFrame frame: WKFrameInfo,
    type: WKMediaCaptureType,
    decisionHandler: @escaping @MainActor (WKPermissionDecision) -> Void
  ) {
    if frame.isMainFrame && isTrustedAppOrigin(protocolName: origin.protocol, host: origin.host, port: origin.port) {
      decisionHandler(.grant)
    } else {
      decisionHandler(.prompt)
    }
  }

  func webView(
    _ webView: WKWebView,
    runOpenPanelWith parameters: WKOpenPanelParameters,
    initiatedByFrame frame: WKFrameInfo,
    completionHandler: @escaping @MainActor ([URL]?) -> Void
  ) {
    let panel = NSOpenPanel()
    panel.canChooseFiles = !parameters.allowsDirectories
    panel.canChooseDirectories = parameters.allowsDirectories
    panel.allowsMultipleSelection = parameters.allowsMultipleSelection
    panel.showsHiddenFiles = true
    panel.beginSheetModal(for: window) { response in
      completionHandler(response == .OK ? panel.urls : nil)
    }
  }

  private func isSafeExternalURL(_ url: URL) -> Bool {
    guard let scheme = url.scheme?.lowercased() else { return false }
    return scheme == "http" || scheme == "https" || scheme == "mailto"
  }

  func webView(
    _ webView: WKWebView,
    createWebViewWith configuration: WKWebViewConfiguration,
    for navigationAction: WKNavigationAction,
    windowFeatures: WKWindowFeatures
  ) -> WKWebView? {
    if let url = navigationAction.request.url, isSafeExternalURL(url) {
      NSWorkspace.shared.open(url)
    }
    return nil
  }

  func webView(
    _ webView: WKWebView,
    decidePolicyFor navigationAction: WKNavigationAction,
    decisionHandler: @escaping @MainActor (WKNavigationActionPolicy) -> Void
  ) {
    if navigationAction.shouldPerformDownload {
      decisionHandler(.download)
      return
    }
    if let url = navigationAction.request.url {
      if url.isFileURL {
        decisionHandler(.cancel)
        return
      }
      if url.scheme?.lowercased() == "mailto" {
        NSWorkspace.shared.open(url)
        decisionHandler(.cancel)
        return
      }
      if navigationAction.targetFrame?.isMainFrame ?? true {
        let isAboutBlank = url.absoluteString == "about:blank"
        let isTrusted =
          isAboutBlank ||
          isTrustedAppOrigin(protocolName: url.scheme, host: url.host, port: url.port ?? 0)
        if !isTrusted {
          if navigationAction.navigationType == .linkActivated && isSafeExternalURL(url) {
            NSWorkspace.shared.open(url)
          }
          decisionHandler(.cancel)
          return
        }
      }
    }
    decisionHandler(.allow)
  }

  func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
    let isFullScreen = window.styleMask.contains(.fullScreen)
    let insetPx = Int(round(84.0 / max(0.8, zoomFactor)))
    webView.evaluateJavaScript(
      (isFullScreen
        ? "document.documentElement.classList.add('mac-fullscreen');"
        : "document.documentElement.classList.remove('mac-fullscreen');") +
      "document.documentElement.style.setProperty('--mac-traffic-inset','\(insetPx)px');"
    )
  }

  func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
    let now = ProcessInfo.processInfo.systemUptime
    recentCrashTimestamps = recentCrashTimestamps.filter { now - $0 < 30.0 }
    recentCrashTimestamps.append(now)
    if recentCrashTimestamps.count > 3 {
      let targetUrl = Self.escapeHtml(serverURL.absoluteString)
      let crashHtml = """
      <!doctype html>
      <html>
      <head>
        <meta charset="utf-8" />
        <style>
          html, body { height: 100%; margin: 0; background: #111215; color: #eceef2; font-family: -apple-system, BlinkMacSystemFont, sans-serif; display: flex; align-items: center; justify-content: center; user-select: none; }
          .card { max-width: 420px; padding: 28px; border-radius: 14px; background: #17181c; border: 1px solid rgba(255,255,255,0.09); text-align: center; }
          h2 { margin: 0 0 8px; font-size: 17px; font-weight: 600; }
          p { margin: 0 0 18px; font-size: 13px; color: #a8aeb9; line-height: 1.5; }
          button { background: #505156; color: #f3f3f3; border: 0; border-radius: 8px; padding: 8px 16px; font-size: 13px; font-weight: 600; cursor: pointer; }
          button:hover { background: #5b5c61; }
        </style>
      </head>
      <body>
        <div class="card">
          <h2>SpruceFable renderer paused after repeated crashes</h2>
          <p>Your projects, threads, and local server are safe. Click below to reload cleanly.</p>
          <button onclick="location.href='\(targetUrl)'">Reload SpruceFable</button>
        </div>
      </body>
      </html>
      """
      webView.loadHTMLString(crashHtml, baseURL: nil)
      return
    }
    let delay = 0.35 * Double(recentCrashTimestamps.count)
    DispatchQueue.main.asyncAfter(deadline: .now() + delay) { [weak self] in
      self?.reloadPage()
    }
  }

  private static func escapeHtml(_ raw: String) -> String {
    raw
      .replacingOccurrences(of: "&", with: "&amp;")
      .replacingOccurrences(of: "<", with: "&lt;")
      .replacingOccurrences(of: ">", with: "&gt;")
      .replacingOccurrences(of: "\"", with: "&quot;")
      .replacingOccurrences(of: "'", with: "&#39;")
  }

  func webView(
    _ webView: WKWebView,
    decidePolicyFor navigationResponse: WKNavigationResponse,
    decisionHandler: @escaping @MainActor (WKNavigationResponsePolicy) -> Void
  ) {
    if let httpResponse = navigationResponse.response as? HTTPURLResponse,
       let disposition = httpResponse.value(forHTTPHeaderField: "Content-Disposition"),
       disposition.lowercased().contains("attachment") {
      decisionHandler(.download)
      return
    }
    if !navigationResponse.canShowMIMEType {
      decisionHandler(.download)
      return
    }
    decisionHandler(.allow)
  }

  func webView(_ webView: WKWebView, navigationAction: WKNavigationAction, didBecome download: WKDownload) {
    activeDownloads[ObjectIdentifier(download)] = (download: download, destination: nil)
    download.delegate = self
  }

  func webView(_ webView: WKWebView, navigationResponse: WKNavigationResponse, didBecome download: WKDownload) {
    activeDownloads[ObjectIdentifier(download)] = (download: download, destination: nil)
    download.delegate = self
  }

  func download(
    _ download: WKDownload,
    decideDestinationUsing response: URLResponse,
    suggestedFilename: String,
    completionHandler: @escaping @MainActor (URL?) -> Void
  ) {
    let savePanel = NSSavePanel()
    savePanel.nameFieldStringValue = suggestedFilename.isEmpty ? "sprucefable-export" : suggestedFilename
    savePanel.canCreateDirectories = true
    if let downloadsDir = FileManager.default.urls(for: .downloadsDirectory, in: .userDomainMask).first {
      savePanel.directoryURL = downloadsDir
    }
    savePanel.beginSheetModal(for: window) { [weak self] result in
      if result == .OK, let dest = savePanel.url {
        if FileManager.default.fileExists(atPath: dest.path) {
          try? FileManager.default.removeItem(at: dest)
        }
        self?.activeDownloads[ObjectIdentifier(download)] = (download: download, destination: dest)
        completionHandler(dest)
      } else {
        self?.activeDownloads.removeValue(forKey: ObjectIdentifier(download))
        completionHandler(nil)
      }
    }
  }

  func downloadDidFinish(_ download: WKDownload) {
    if let entry = activeDownloads.removeValue(forKey: ObjectIdentifier(download)),
       let dest = entry.destination {
      NSWorkspace.shared.activateFileViewerSelecting([dest])
    }
  }

  func download(_ download: WKDownload, didFailWithError error: Error, resumeData: Data?) {
    activeDownloads.removeValue(forKey: ObjectIdentifier(download))
    let nsErr = error as NSError
    if nsErr.domain == NSURLErrorDomain && nsErr.code == NSURLErrorCancelled {
      return
    }
    let alert = NSAlert()
    alert.messageText = "Download failed"
    alert.informativeText = error.localizedDescription
    alert.alertStyle = .warning
    alert.beginSheetModal(for: window, completionHandler: nil)
  }

  func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
    let nsErr = error as NSError
    if (nsErr.domain == NSURLErrorDomain && nsErr.code == NSURLErrorCancelled) ||
       (nsErr.domain == "WebKitErrorDomain" && nsErr.code == 102) {
      return
    }
    if serverState == .starting {
      return
    }
    if let failingUrl = nsErr.userInfo[NSURLErrorFailingURLErrorKey] as? URL,
       !isTrustedAppOrigin(protocolName: failingUrl.scheme, host: failingUrl.host, port: failingUrl.port ?? 0) {
      return
    }
    if externalServerURL == nil && bundledNodeURL() != nil {
      showServerErrorPage(
        title: "Lost connection to SpruceFable local server",
        detail: "The embedded server on \(serverURL.absoluteString) is not responding right now."
      )
      return
    }

    let targetUrlHtml = Self.escapeHtml(serverURL.absoluteString)
    let targetUrlJs = serverURL.absoluteString
      .replacingOccurrences(of: "\\", with: "\\\\")
      .replacingOccurrences(of: "'", with: "\\'")
    let html = """
    <!doctype html>
    <html>
    <head>
      <meta charset="utf-8" />
      <style>
        html, body {
          height: 100%; margin: 0; background: #111215; color: #eceef2;
          font-family: -apple-system, BlinkMacSystemFont, sans-serif;
          display: flex; align-items: center; justify-content: center;
          user-select: none;
        }
        .drag-bar { position: fixed; top: 0; left: 0; right: 0; height: 48px; cursor: grab; }
        .card {
          max-width: 420px; padding: 28px; border-radius: 14px;
          background: #17181c; border: 1px solid rgba(255,255,255,0.09);
          text-align: center;
        }
        h2 { margin: 0 0 8px; font-size: 17px; font-weight: 600; }
        p { margin: 0 0 18px; font-size: 13px; color: #a8aeb9; line-height: 1.5; }
        code { background: rgba(255,255,255,0.06); padding: 2px 6px; border-radius: 5px; user-select: text; }
        .status { margin-top: 12px; font-size: 11.5px; color: #8b92a1; }
        button {
          background: #eceef2; color: #111215; border: 0; border-radius: 8px;
          padding: 8px 16px; font-size: 13px; font-weight: 600; cursor: pointer;
        }
      </style>
    </head>
    <body>
      <div class="drag-bar" onmousedown="if(event.button===0&&window.webkit&&window.webkit.messageHandlers&&window.webkit.messageHandlers.bldyWindow){window.webkit.messageHandlers.bldyWindow.postMessage({action:'drag'});}"></div>
      <div class="card">
        <h2>SpruceFable server is not reachable</h2>
        <p>Waiting for <code>\(targetUrlHtml)</code> to become ready.</p>
        <button onclick="location.href='\(targetUrlJs)'">Retry connection</button>
        <div class="status" id="st">Checking server every 3 seconds...</div>
      </div>
      <script>
        (function poll() {
          fetch('\(targetUrlJs)/api/health', { cache: 'no-store' })
            .then(function(r) { if (r.ok) location.href = '\(targetUrlJs)'; else setTimeout(poll, 3000); })
            .catch(function() { setTimeout(poll, 3000); });
        })();
      </script>
    </body>
    </html>
    """
    webView.loadHTMLString(html, baseURL: nil)
  }
}

@main
@MainActor
struct SpruceFableStandaloneMain {
  static func main() {
    let app = NSApplication.shared
    app.setActivationPolicy(.regular)
    let delegate = SpruceFableAppDelegate()
    app.delegate = delegate
    withExtendedLifetime(delegate) {
      app.run()
    }
  }
}
