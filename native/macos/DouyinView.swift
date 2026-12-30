import AppKit
import Darwin
import Dispatch
import WebKit

private let homeURL = URL(string: "https://www.douyin.com/")!

private func emit(_ line: String) {
    print(line)
    fflush(stdout)
}

private func fatal(_ code: String) -> Never {
    emit("error \(code)")
    exit(1)
}

private func lockProfile(_ path: String) -> Int32 {
    do {
        try FileManager.default.createDirectory(atPath: path, withIntermediateDirectories: true,
                                                attributes: [.posixPermissions: 0o700])
    } catch {
        fatal("PROFILE_DIRECTORY")
    }
    let directory = open(path, O_RDONLY | O_DIRECTORY | O_CLOEXEC | O_NOFOLLOW)
    guard directory >= 0 else { fatal("PROFILE_DIRECTORY") }
    defer { close(directory) }
    var info = stat()
    guard fstat(directory, &info) == 0, info.st_uid == geteuid(),
          info.st_mode & 0o022 == 0 else { fatal("PROFILE_DIRECTORY") }

    // Keep the file in place: all contenders must lock the same inode.
    let lockPath = (path as NSString).appendingPathComponent(".douyin-view.lock")
    let fd = open(lockPath, O_RDWR | O_CREAT | O_CLOEXEC | O_NOFOLLOW, 0o600)
    guard fd >= 0, fstat(fd, &info) == 0, info.st_uid == geteuid(),
          info.st_mode & mode_t(S_IFMT) == mode_t(S_IFREG) else { fatal("PROFILE_LOCK") }
    while flock(fd, LOCK_EX | LOCK_NB) != 0 {
        if errno == EINTR { continue }
        fatal(errno == EWOULDBLOCK ? "PROFILE_IN_USE" : "PROFILE_LOCK")
    }
    return fd
}

private func allowed(_ url: URL?) -> Bool {
    guard let url else { return false }
    // window.open() can start with an empty document before assigning its URL.
    if url.absoluteString == "about:blank" { return true }
    guard let parts = URLComponents(url: url, resolvingAgainstBaseURL: false),
          parts.scheme?.lowercased() == "https", parts.user == nil, parts.password == nil,
          parts.port == nil || parts.port == 443, let host = parts.host?.lowercased() else { return false }
    return host == "douyin.com" || host.hasSuffix(".douyin.com")
}

@MainActor
private final class Panel: NSObject, NSApplicationDelegate, NSWindowDelegate, WKNavigationDelegate, WKUIDelegate {
    private let profile: UUID
    private var window: NSWindow!
    private var view: WKWebView!
    private var popup: NSWindow?
    private var popupView: WKWebView?
    private var input: DispatchSourceRead?
    private var line: [UInt8] = []
    private var droppingLine = false
    private var closing = false
    private var parked = false

    init(profile: UUID) { self.profile = profile }

    func applicationDidFinishLaunching(_ notification: Notification) {
        let config = WKWebViewConfiguration()
        config.websiteDataStore = WKWebsiteDataStore(forIdentifier: profile)
        config.preferences.javaScriptCanOpenWindowsAutomatically = true
        view = makeView(config)
        window = makeWindow(title: "抖音", width: 1000, height: 760, view: view)

        let source = DispatchSource.makeReadSource(fileDescriptor: STDIN_FILENO, queue: .main)
        source.setEventHandler { [weak self] in self?.readCommands() }
        input = source
        source.resume()
        emit("ready")
        view.load(URLRequest(url: homeURL))
    }

    private func makeView(_ config: WKWebViewConfiguration) -> WKWebView {
        let webView = WKWebView(frame: .zero, configuration: config)
        webView.navigationDelegate = self
        webView.uiDelegate = self
        return webView
    }

    private func makeWindow(title: String, width: CGFloat, height: CGFloat, view: WKWebView) -> NSWindow {
        let newWindow = NSWindow(contentRect: NSRect(x: 0, y: 0, width: width, height: height),
                                 styleMask: [.titled, .closable, .resizable], backing: .buffered, defer: false)
        newWindow.isReleasedWhenClosed = false
        newWindow.title = title
        newWindow.contentView = view
        newWindow.delegate = self
        newWindow.center()
        return newWindow
    }

    private func parkMedia(_ suspended: Bool) {
        guard parked != suspended else { return }
        parked = suspended
        // Lift only our suspension on return. Never force a site player to play.
        view.setAllMediaPlaybackSuspended(suspended, completionHandler: nil)
        popupView?.setAllMediaPlaybackSuspended(suspended, completionHandler: nil)
    }

    private func hide() {
        parkMedia(true)
        popup?.orderOut(nil)
        window.orderOut(nil)
        emit("visibility hidden")
    }

    private func show() {
        window.makeKeyAndOrderFront(nil)
        parkMedia(false)
        showPopup()
        NSApp.activate(ignoringOtherApps: true)
        emit(window.isVisible ? "visibility shown" : "visibility hidden")
    }

    private func showPopup() {
        guard let popup, window.isVisible else { return }
        if popup.parent == nil { window.addChildWindow(popup, ordered: .above) }
        popup.makeKeyAndOrderFront(nil)
    }

    private func closePopup() {
        guard let popup else { return }
        self.popup = nil
        popupView = nil
        popup.parent?.removeChildWindow(popup)
        popup.close()
    }

    func windowShouldClose(_ sender: NSWindow) -> Bool {
        if sender === window { hide() }
        else if sender === popup { closePopup() }
        return false
    }

    func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration,
                 for navigationAction: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
        guard !closing, webView === view, popup == nil, navigationAction.targetFrame == nil,
              allowed(navigationAction.request.url), !navigationAction.shouldPerformDownload else { return nil }
        // WebKit's configuration preserves window.opener and shares the persistent profile.
        // WebKit itself performs the initial load on the returned view.
        let child = makeView(configuration)
        if parked { child.setAllMediaPlaybackSuspended(true, completionHandler: nil) }
        popupView = child
        popup = makeWindow(title: "抖音登录", width: 680, height: 640, view: child)
        showPopup()
        return child
    }

    func webViewDidClose(_ webView: WKWebView) {
        if webView === popupView { closePopup() }
    }

    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        // Applies to frame navigation, not ordinary media and CDN subresources.
        decisionHandler(allowed(action.request.url) && !action.shouldPerformDownload ? .allow : .cancel)
    }

    func webView(_ webView: WKWebView, decidePolicyFor response: WKNavigationResponse,
                 decisionHandler: @escaping (WKNavigationResponsePolicy) -> Void) {
        decisionHandler(allowed(response.response.url) && response.canShowMIMEType ? .allow : .cancel)
    }

    func webView(_ webView: WKWebView, runOpenPanelWith parameters: WKOpenPanelParameters,
                 initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping ([URL]?) -> Void) {
        completionHandler(nil)
    }

    func webView(_ webView: WKWebView, requestMediaCapturePermissionFor origin: WKSecurityOrigin,
                 initiatedByFrame frame: WKFrameInfo, type: WKMediaCaptureType,
                 decisionHandler: @escaping (WKPermissionDecision) -> Void) {
        decisionHandler(.deny)
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        if webView === view, !closing { emit("loaded") }
    }

    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
        loadFailed(webView, error)
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        loadFailed(webView, error)
    }

    private func loadFailed(_ webView: WKWebView, _ error: Error) {
        let nsError = error as NSError
        guard webView === view, !closing,
              !(nsError.domain == NSURLErrorDomain && nsError.code == NSURLErrorCancelled) else { return }
        emit("load-error LOAD_FAILED")
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        if webView === view, !closing { emit("load-error WEB_PROCESS_TERMINATED") }
        else if webView === popupView { closePopup() }
    }

    private func readCommands() {
        var bytes = [UInt8](repeating: 0, count: 4096)
        let count = bytes.withUnsafeMutableBytes { read(STDIN_FILENO, $0.baseAddress, $0.count) }
        if count < 0, errno == EINTR || errno == EAGAIN { return }
        guard count > 0 else { quit(); return }
        for byte in bytes.prefix(count) {
            if byte == 10 {
                if !droppingLine {
                    if line.last == 13 { line.removeLast() }
                    command(String(decoding: line, as: UTF8.self))
                }
                line.removeAll(keepingCapacity: true)
                droppingLine = false
                if closing { return }
            } else if byte == 0 || line.count == 8191 {
                droppingLine = true
            } else if !droppingLine {
                line.append(byte)
            }
        }
    }

    private func command(_ line: String) {
        switch line {
        case "show": show()
        case "hide": hide()
        case "reload":
            if view.url != nil { view.reload() }
            else { view.load(URLRequest(url: homeURL)) }
        case "close": quit()
        default: break
        }
    }

    private func quit() {
        guard !closing else { return }
        closing = true
        input?.cancel()
        input = nil
        closePopup()
        view.stopLoading()
        window.close()
        NSApp.terminate(nil)
    }

    func applicationWillTerminate(_ notification: Notification) { emit("closed") }
}

@main
private struct DouyinView {
    @MainActor static func main() {
        signal(SIGPIPE, SIG_IGN)
        umask(0o077)
        let args = CommandLine.arguments
        guard args.count == 3, let profile = UUID(uuidString: args[1]),
              profile.uuidString != "00000000-0000-0000-0000-000000000000",
              args[2].hasPrefix("/") else { fatal("INVALID_ARGUMENTS") }
        // The kernel releases the descriptor on exit, including forced termination.
        let lock = lockProfile(args[2])
        defer { close(lock) }
        let app = NSApplication.shared
        guard app.setActivationPolicy(.accessory) else { fatal("NO_DISPLAY") }
        let panel = Panel(profile: profile)
        app.delegate = panel
        withExtendedLifetime(panel) { app.run() }
    }
}
