// Lightweight macOS app for Agent Hub: a native window (the system WebKit) over the same server and UI.
// It runs server.js with the Node you already have, or uses a hub that is already running on the port.
import Cocoa
import UserNotifications
import WebKit

let port = ProcessInfo.processInfo.environment["PORT"] ?? "9999"
let base = URL(string: "http://127.0.0.1:\(port)/")!
let logURL = FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent(".agent-hub/logs/app.log")
let appDir = Bundle.main.resourceURL!.appendingPathComponent("app")

// The page's Notification API, which WKWebView lacks, backed by macOS notifications.
let notificationShim = """
(() => {
  if ('Notification' in window) return
  const post = m => window.webkit.messageHandlers.notify.postMessage(m)
  const open = {}
  class N {
    constructor(title, o = {}) { this.tag = o.tag || String(Math.random()); open[this.tag] = this; post({ title, body: o.body || '', tag: this.tag }) }
    close() { delete open[this.tag] }
  }
  N.permission = '__PERMISSION__'
  N.requestPermission = async () => (N.permission = await post({ request: true }))
  window.Notification = N
  window.__agentHubNotificationClick = tag => open[tag]?.onclick?.()
})()
"""

func shell(_ path: String, _ args: [String], timeout: TimeInterval = 5) -> String? {
  let p = Process()
  p.executableURL = URL(fileURLWithPath: path)
  p.arguments = args
  let out = Pipe()
  p.standardOutput = out
  p.standardError = FileHandle.nullDevice
  p.standardInput = FileHandle.nullDevice
  guard (try? p.run()) != nil else { return nil }
  let deadline = Date().addingTimeInterval(timeout)
  while p.isRunning && Date() < deadline { usleep(50_000) }
  if p.isRunning { p.terminate(); return nil }
  return String(decoding: out.fileHandleForReading.readDataToEndOfFile(), as: UTF8.self)
}

// Apps opened from Finder get a bare PATH. Ask the login shell for PATH and node, as a terminal sees them.
func findNode() -> (node: URL, path: String)? {
  let sh = ProcessInfo.processInfo.environment["SHELL"] ?? "/bin/zsh"
  var path = ProcessInfo.processInfo.environment["PATH"] ?? "/usr/bin:/bin:/usr/sbin:/sbin"
  var node: String?
  if let out = shell(sh, ["-ilc", "printf '__AH__%s__AH__%s__AH__' \"$PATH\" \"$(command -v node)\""]) {
    let parts = out.components(separatedBy: "__AH__")
    if parts.count >= 4 {
      if !parts[1].isEmpty { path = parts[1] }
      if !parts[2].isEmpty { node = parts[2] }
    }
  }
  if node == nil {
    node = (path.split(separator: ":").map(String.init) + ["/opt/homebrew/bin", "/usr/local/bin"])
      .map { $0 + "/node" }.first { FileManager.default.isExecutableFile(atPath: $0) }
  }
  guard let node else { return nil }
  // Version managers (fnm, nvm) hand out short lived shim folders: use the real install folder.
  let real = URL(fileURLWithPath: node).resolvingSymlinksInPath()
  return (real, real.deletingLastPathComponent().path + ":" + path)
}

func isHub() async -> Bool {
  var req = URLRequest(url: base)
  req.timeoutInterval = 1.5
  guard let (data, res) = try? await URLSession.shared.data(for: req), (res as? HTTPURLResponse)?.statusCode == 200 else { return false }
  return String(decoding: data, as: UTF8.self).contains("<title>Agent Hub</title>")
}

func logTail() -> String {
  let text = (try? String(contentsOf: logURL, encoding: .utf8)) ?? ""
  return text.split(separator: "\n", omittingEmptySubsequences: false).suffix(15).joined(separator: "\n")
}

class AppDelegate: NSObject, NSApplicationDelegate, WKNavigationDelegate, WKUIDelegate, WKDownloadDelegate, WKScriptMessageHandlerWithReply, UNUserNotificationCenterDelegate {
  var window: NSWindow!
  var webView: WKWebView!
  var server: Process?
  var quitting = false

  func applicationDidFinishLaunching(_ note: Notification) {
    buildMenu()
    window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 1440, height: 900), styleMask: [.titled, .closable, .miniaturizable, .resizable], backing: .buffered, defer: false)
    window.title = "Agent Hub"
    window.minSize = NSSize(width: 900, height: 600)
    window.backgroundColor = NSColor(red: 0x0e / 255, green: 0x0f / 255, blue: 0x11 / 255, alpha: 1)
    window.isReleasedWhenClosed = false
    window.center()
    window.setFrameAutosaveName("AgentHubMain")
    window.makeKeyAndOrderFront(nil)
    NSApp.activate(ignoringOtherApps: true)
    UNUserNotificationCenter.current().delegate = self
    Task { @MainActor in
      do {
        try await startServer()
        await loadUI()
      } catch {
        fail("Agent Hub could not start", "\(error.localizedDescription)\n\n\(logTail())")
      }
    }
  }

  @MainActor func startServer() async throws {
    if await isHub() { return }
    guard let found = await Task.detached(operation: findNode).value else {
      throw NSError(domain: "AgentHub", code: 1, userInfo: [NSLocalizedDescriptionKey: "Node.js was not found. Install Node 24 or newer (for example: brew install node), then open Agent Hub again."])
    }
    try FileManager.default.createDirectory(at: logURL.deletingLastPathComponent(), withIntermediateDirectories: true)
    if !FileManager.default.fileExists(atPath: logURL.path) { FileManager.default.createFile(atPath: logURL.path, contents: nil) }
    let log = try FileHandle(forWritingTo: logURL)
    log.seekToEndOfFile()
    log.write("\n--- \(ISO8601DateFormatter().string(from: Date())) starting Agent Hub with \(found.node.path) ---\n".data(using: .utf8)!)

    let p = Process()
    p.executableURL = found.node
    p.arguments = [appDir.appendingPathComponent("server.js").path]
    p.currentDirectoryURL = appDir
    var env = ProcessInfo.processInfo.environment
    env["PATH"] = found.path
    env["PORT"] = port
    p.environment = env
    p.standardOutput = log
    p.standardError = log
    p.standardInput = FileHandle.nullDevice
    p.terminationHandler = { proc in
      DispatchQueue.main.async {
        self.server = nil
        if self.quitting { return NSApp.reply(toApplicationShouldTerminate: true) }
        self.fail("Agent Hub stopped", "The server exited (code \(proc.terminationStatus)).\n\n\(logTail())\n\nFull log: \(logURL.path)")
      }
    }
    try p.run()
    server = p
    for _ in 0..<120 {
      if server == nil { return }
      if await isHub() { return }
      try await Task.sleep(nanoseconds: 250_000_000)
    }
    throw NSError(domain: "AgentHub", code: 2, userInfo: [NSLocalizedDescriptionKey: "Agent Hub did not start on port \(port). See \(logURL.path)"])
  }

  @MainActor func loadUI() async {
    let settings = await UNUserNotificationCenter.current().notificationSettings()
    let permission = [.authorized: "granted", .provisional: "granted", .denied: "denied"][settings.authorizationStatus] ?? "default"
    let config = WKWebViewConfiguration()
    config.userContentController.addScriptMessageHandler(self, contentWorld: .page, name: "notify")
    config.userContentController.addUserScript(WKUserScript(source: notificationShim.replacingOccurrences(of: "__PERMISSION__", with: permission), injectionTime: .atDocumentStart, forMainFrameOnly: true))
    config.mediaTypesRequiringUserActionForPlayback = []
    webView = WKWebView(frame: .zero, configuration: config)
    webView.navigationDelegate = self
    webView.uiDelegate = self
    webView.setValue(false, forKey: "drawsBackground")
    window.contentView = webView
    webView.load(URLRequest(url: base))
  }

  func fail(_ title: String, _ text: String) {
    let alert = NSAlert()
    alert.messageText = title
    alert.informativeText = text
    alert.runModal()
    quitting = true
    NSApp.terminate(nil)
  }

  func isLocal(_ url: URL) -> Bool {
    ["blob", "about", "data"].contains(url.scheme ?? "") || (url.host == base.host && url.port == base.port)
  }

  func openOutside(_ url: URL?) {
    if let url, ["http", "https", "mailto"].contains(url.scheme ?? "") { NSWorkspace.shared.open(url) }
  }

  // Links outside the hub open in the normal browser; downloads (CSV export) go to ~/Downloads.
  func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
    if action.shouldPerformDownload { return decisionHandler(.download) }
    guard let url = action.request.url, action.targetFrame?.isMainFrame != false, !isLocal(url) else { return decisionHandler(.allow) }
    openOutside(url)
    decisionHandler(.cancel)
  }

  func webView(_ webView: WKWebView, navigationAction: WKNavigationAction, didBecome download: WKDownload) {
    download.delegate = self
  }

  func webView(_ webView: WKWebView, navigationResponse: WKNavigationResponse, didBecome download: WKDownload) {
    download.delegate = self
  }

  func download(_ download: WKDownload, decideDestinationUsing response: URLResponse, suggestedFilename: String, completionHandler: @escaping (URL?) -> Void) {
    let folder = FileManager.default.urls(for: .downloadsDirectory, in: .userDomainMask)[0]
    let name = suggestedFilename as NSString
    var dest = folder.appendingPathComponent(suggestedFilename)
    var n = 1
    while FileManager.default.fileExists(atPath: dest.path) {
      dest = folder.appendingPathComponent("\(name.deletingPathExtension) (\(n)).\(name.pathExtension)")
      n += 1
    }
    completionHandler(dest)
    downloads[ObjectIdentifier(download)] = dest
  }

  var downloads: [ObjectIdentifier: URL] = [:]
  func downloadDidFinish(_ download: WKDownload) {
    if let dest = downloads.removeValue(forKey: ObjectIdentifier(download)) { NSWorkspace.shared.activateFileViewerSelecting([dest]) }
  }

  // target=_blank links
  func webView(_ webView: WKWebView, createWebViewWith config: WKWebViewConfiguration, for action: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
    if let url = action.request.url {
      if isLocal(url) { webView.load(action.request) } else { openOutside(url) }
    }
    return nil
  }

  func webView(_ webView: WKWebView, runJavaScriptAlertPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping () -> Void) {
    let alert = NSAlert()
    alert.messageText = message
    alert.beginSheetModal(for: window) { _ in completionHandler() }
  }

  func webView(_ webView: WKWebView, runJavaScriptConfirmPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (Bool) -> Void) {
    let alert = NSAlert()
    alert.messageText = message
    alert.addButton(withTitle: "OK")
    alert.addButton(withTitle: "Cancel")
    alert.beginSheetModal(for: window) { completionHandler($0 == .alertFirstButtonReturn) }
  }

  // <input type=file> for attachments
  func webView(_ webView: WKWebView, runOpenPanelWith parameters: WKOpenPanelParameters, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping ([URL]?) -> Void) {
    let panel = NSOpenPanel()
    panel.allowsMultipleSelection = parameters.allowsMultipleSelection
    panel.canChooseDirectories = parameters.allowsDirectories
    panel.beginSheetModal(for: window) { completionHandler($0 == .OK ? panel.urls : nil) }
  }

  // Notification shim: permission requests and showing notifications
  func userContentController(_ ucc: WKUserContentController, didReceive message: WKScriptMessage, replyHandler: @escaping (Any?, String?) -> Void) {
    let body = message.body as? [String: Any] ?? [:]
    let center = UNUserNotificationCenter.current()
    if body["request"] != nil {
      center.requestAuthorization(options: [.alert, .sound]) { granted, _ in
        DispatchQueue.main.async { replyHandler(granted ? "granted" : "denied", nil) }
      }
      return
    }
    let content = UNMutableNotificationContent()
    content.title = body["title"] as? String ?? ""
    content.body = body["body"] as? String ?? ""
    let tag = body["tag"] as? String ?? UUID().uuidString
    content.userInfo = ["tag": tag]
    center.add(UNNotificationRequest(identifier: tag, content: content, trigger: nil))
    replyHandler(nil, nil)
  }

  func userNotificationCenter(_ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse, withCompletionHandler done: @escaping () -> Void) {
    let tag = response.notification.request.content.userInfo["tag"] as? String ?? ""
    DispatchQueue.main.async {
      self.window.makeKeyAndOrderFront(nil)
      NSApp.activate(ignoringOtherApps: true)
      let arg = (try? String(data: JSONSerialization.data(withJSONObject: [tag]), encoding: .utf8)) ?? "[\"\"]"
      self.webView?.evaluateJavaScript("window.__agentHubNotificationClick(...\(arg))")
      done()
    }
  }

  // Closing the window keeps the app running, like other Mac apps; the Dock icon brings it back.
  func applicationShouldHandleReopen(_ app: NSApplication, hasVisibleWindows: Bool) -> Bool {
    window.makeKeyAndOrderFront(nil)
    return true
  }

  // Stop the server we started, with its AI runs and dev servers, before quitting.
  func applicationShouldTerminate(_ app: NSApplication) -> NSApplication.TerminateReply {
    guard let server, server.isRunning else { return .terminateNow }
    quitting = true
    server.terminate()
    DispatchQueue.main.asyncAfter(deadline: .now() + 3) {
      if self.server != nil {
        kill(server.processIdentifier, SIGKILL)
        NSApp.reply(toApplicationShouldTerminate: true)
      }
    }
    return .terminateLater
  }

  @objc func reload() {
    webView?.reload()
  }

  @objc func showMainWindow() {
    window.makeKeyAndOrderFront(nil)
  }

  func buildMenu() {
    let bar = NSMenu()
    func menu(_ title: String, _ items: [NSMenuItem]) {
      let item = NSMenuItem()
      item.submenu = NSMenu(title: title)
      items.forEach { item.submenu!.addItem($0) }
      bar.addItem(item)
    }
    func item(_ title: String, _ action: Selector?, _ key: String, _ mods: NSEvent.ModifierFlags = .command) -> NSMenuItem {
      let i = NSMenuItem(title: title, action: action, keyEquivalent: key)
      i.keyEquivalentModifierMask = mods
      return i
    }
    menu("Agent Hub", [
      item("About Agent Hub", #selector(NSApplication.orderFrontStandardAboutPanel(_:)), ""),
      .separator(),
      item("Hide Agent Hub", #selector(NSApplication.hide(_:)), "h"),
      item("Hide Others", #selector(NSApplication.hideOtherApplications(_:)), "h", [.command, .option]),
      item("Show All", #selector(NSApplication.unhideAllApplications(_:)), ""),
      .separator(),
      item("Quit Agent Hub", #selector(NSApplication.terminate(_:)), "q"),
    ])
    menu("Edit", [
      item("Undo", Selector(("undo:")), "z"),
      item("Redo", Selector(("redo:")), "z", [.command, .shift]),
      .separator(),
      item("Cut", #selector(NSText.cut(_:)), "x"),
      item("Copy", #selector(NSText.copy(_:)), "c"),
      item("Paste", #selector(NSText.paste(_:)), "v"),
      item("Select All", #selector(NSText.selectAll(_:)), "a"),
    ])
    menu("View", [
      item("Reload", #selector(reload), "r"),
      item("Enter Full Screen", #selector(NSWindow.toggleFullScreen(_:)), "f", [.command, .control]),
    ])
    let windowMenu = [
      item("Minimize", #selector(NSWindow.performMiniaturize(_:)), "m"),
      item("Zoom", #selector(NSWindow.performZoom(_:)), ""),
      item("Close", #selector(NSWindow.performClose(_:)), "w"),
      .separator(),
      item("Agent Hub", #selector(showMainWindow), "0"),
    ]
    menu("Window", windowMenu)
    NSApp.mainMenu = bar
    NSApp.windowsMenu = bar.items.last?.submenu
  }
}

let app = NSApplication.shared
let delegate = AppDelegate()
app.delegate = delegate
app.setActivationPolicy(.regular)
app.run()
