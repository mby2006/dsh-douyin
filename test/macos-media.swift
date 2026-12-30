import AppKit
import WebKit

// Exercise the production policy and issue the real WebKit requests without
// loading a site. Record the commands, not the device's audio output.
@MainActor
private final class Recorder {
    let view: WKWebView
    var requests = [Bool]()

    init() {
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .nonPersistent()
        view = WKWebView(frame: .zero, configuration: config)
    }

    func suspend(_ value: Bool) {
        requests.append(value)
        view.applyPlaybackSuspension(value)
    }
}

@main
private struct MediaTest {
    @MainActor static func main() {
        _ = NSApplication.shared
        let primary = Recorder(), first = Recorder(), second = Recorder()
        let media = WindowMedia(main: primary.suspend)
        precondition(primary.requests == [true])
        media.popup = first.suspend
        media.setParked(true)
        precondition(first.requests == [true])
        media.setParked(false)
        media.setParked(false)
        precondition(first.requests == [true, false])
        media.popup = nil
        media.popup = second.suspend
        precondition(second.requests.isEmpty)
        media.setParked(true)
        media.setParked(true)
        media.setParked(false)
        precondition(primary.requests == [true, false, true, false])
        precondition(first.requests == [true, false])
        precondition(second.requests == [true, false])
        print("WKWebView suspension requests paired across hide, show and popup replacement")
    }
}
