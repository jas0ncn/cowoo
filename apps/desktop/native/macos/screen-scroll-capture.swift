import AppKit
import ApplicationServices
import Carbon
import ScreenCaptureKit

@available(macOS 14.0, *)
final class ScreenScrollCapture {
    private let display: CGRect
    private let selection: CGRect
    private let window: WindowTarget
    private let ignored: Set<Int>
    private let own: Set<Int>
    private let filter: SCContentFilter
    private let config: SCStreamConfiguration
    private var stitch: ScrollStitchSession

    private init(display: CGRect, selection: CGRect, window: WindowTarget, ignored: Set<Int>,
                 own: Set<Int>, filter: SCContentFilter, config: SCStreamConfiguration, first: ScrollFrame) {
        self.display = display
        self.selection = selection
        self.window = window
        self.ignored = ignored
        self.own = own
        self.filter = filter
        self.config = config
        stitch = ScrollStitchSession(first: first)
    }

    static func start(_ request: Payload, excluded: Set<Int>) async throws -> ScreenScrollCapture {
        guard !desktopIsLocked(), !IsSecureEventInputEnabled(), CGPreflightScreenCaptureAccess(),
              let display = rect(request["display"]), let selection = rect(request["rect"]),
              display.contains(selection),
              let target = request["targetWindowId"] as? Int else { throw HelperError.captureUnavailable }
        let ignored = Set(request["ignoreWindowIds"] as? [Int] ?? [])
        let own = Set(request["ownPids"] as? [Int] ?? []).union([Int(getpid())])
        guard let window = visibleTarget(selection, display: display, ignored: ignored, own: own),
              window.id == target else { throw HelperError.captureUnavailable }
        let content = try await SCShareableContent.excludingDesktopWindows(false, onScreenWindowsOnly: true)
        guard let screen = content.displays.first(where: { sameBounds(CGDisplayBounds($0.displayID), display) })
        else { throw HelperError.captureUnavailable }
        let filter = SCContentFilter(display: screen, excludingApplications: content.applications.filter {
            excluded.contains(Int($0.processID))
        }, exceptingWindows: [])
        let config = SCStreamConfiguration()
        config.sourceRect = selection.offsetBy(dx: -display.minX, dy: -display.minY)
        let pixelsWide = CGDisplayCopyDisplayMode(screen.displayID)?.pixelWidth ?? CGDisplayPixelsWide(screen.displayID)
        let scale = min(Double(pixelsWide) / display.width, 1600 / selection.width, 12_000 / selection.height)
        config.width = max(1, Int((selection.width * scale).rounded()))
        config.height = max(1, Int((selection.height * scale).rounded()))
        config.showsCursor = false
        let image = try await SCScreenshotManager.captureImage(contentFilter: filter, configuration: config)
        guard let stillVisible = visibleTarget(selection, display: display, ignored: ignored, own: own),
              window.id == stillVisible.id, window.pid == stillVisible.pid,
              sameBounds(window.bounds, stillVisible.bounds, slop: 2),
              let frame = ScrollFrame(image: image) else { throw HelperError.captureUnavailable }
        return ScreenScrollCapture(display: display, selection: selection, window: window,
                                   ignored: ignored, own: own, filter: filter, config: config, first: frame)
    }

    private static func visibleTarget(_ selection: CGRect, display: CGRect, ignored: Set<Int>,
                                      own: Set<Int>) -> WindowTarget? {
        guard !desktopIsLocked(), !IsSecureEventInputEnabled(),
              case .external(let window) = topWindow(at: CGPoint(x: selection.midX, y: selection.midY),
                                                     display: display, ignoring: ignored, ownPids: own,
                                                     visibleSelection: selection),
              window.bounds.contains(selection) else { return nil }
        if AXIsProcessTrusted() {
            let application = AXUIElementCreateApplication(window.pid)
            AXUIElementSetMessagingTimeout(application, 0.06)
            if let focused = attribute(application, kAXFocusedUIElementAttribute),
               CFGetTypeID(focused) == AXUIElementGetTypeID(),
               secure(unsafeDowncast(focused, to: AXUIElement.self)) { return nil }
        }
        return window
    }

    private var targetUnchanged: Bool {
        guard let current = Self.visibleTarget(selection, display: display, ignored: ignored, own: own)
        else { return false }
        return current.id == window.id && current.pid == window.pid && sameBounds(current.bounds, window.bounds, slop: 2)
    }

    var initialSample: Payload { stitch.sample(since: 0) }

    func step(includePreview: Bool = true) async throws -> Payload {
        guard !desktopIsLocked(), !IsSecureEventInputEnabled() else { throw HelperError.captureUnavailable }
        if stitch.stopReason != nil { return stitch.progress }
        guard targetUnchanged else {
            stitch.windowChanged()
            return stitch.progress
        }
        let image = try await SCScreenshotManager.captureImage(contentFilter: filter, configuration: config)
        guard !desktopIsLocked(), !IsSecureEventInputEnabled() else { throw HelperError.captureUnavailable }
        let accepted = stitch.frameCount
        if targetUnchanged, let frame = ScrollFrame(image: image) { stitch.append(frame) }
        else { stitch.windowChanged() }
        return includePreview ? stitch.sample(since: accepted) : stitch.progress
    }

    func finish(allowPartial: Bool) async throws -> Payload {
        guard !desktopIsLocked(), !IsSecureEventInputEnabled() else { throw HelperError.captureUnavailable }
        if stitch.stopReason == nil { _ = try await step(includePreview: false) }
        return try stitch.finish(allowPartial: allowPartial)
    }
}
