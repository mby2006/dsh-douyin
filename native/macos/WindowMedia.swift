import WebKit

// A newly created panel can navigate before the first show command. Pair
// suspension requests with the lifetime of each view, including late popups.
@MainActor
final class WindowMedia {
    typealias Suspend = @MainActor (Bool) -> Void
    private let main: Suspend
    private(set) var parked = true
    var popup: Suspend? {
        didSet { if parked { popup?(true) } }
    }

    init(main: @escaping Suspend) {
        self.main = main
        main(true)
    }

    func setParked(_ value: Bool) {
        guard parked != value else { return }
        parked = value
        main(value)
        popup?(value)
    }
}

extension WKWebView {
    @MainActor func applyPlaybackSuspension(_ suspended: Bool) {
        // Lift only our suspension on return. Never force a site player to play.
        setAllMediaPlaybackSuspended(suspended, completionHandler: nil)
    }
}
