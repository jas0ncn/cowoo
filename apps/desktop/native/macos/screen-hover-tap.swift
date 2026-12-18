import AppKit
import ApplicationServices
import Carbon

struct HoverTapAreas {
    var work: [CGRect] = []
    var passthrough: [CGRect] = []

    enum Route { case pick, leave, pass }
    private(set) var lastPick: CGPoint? = nil

    mutating func route(_ point: CGPoint) -> Route {
        if picks(point) {
            lastPick = point
            return .pick
        }
        guard lastPick != nil else { return .pass }
        lastPick = nil
        return .leave
    }

    func picks(_ point: CGPoint) -> Bool {
        work.contains { $0.contains(point) } && !passthrough.contains { $0.contains(point) }
    }
}

// All state belongs to the main run loop. No AX calls, JSON encoding or pipe writes in the tap.
final class ScreenHoverTap: @unchecked Sendable {
    static let shared = ScreenHoverTap()
    private let output = DispatchQueue(label: "cowoo.screen.hover-events")
    private var port: CFMachPort?
    private var source: CFRunLoopSource?
    private var watchdog: Timer?
    private var drag: Any?
    private var areas = HoverTapAreas()
    private var token = 0
    private var expires: TimeInterval = 0
    private var start: CGPoint?
    private var lastHover: TimeInterval = 0
    private var trailingPoint: CGPoint?

    @MainActor func configure(_ request: Payload) -> Payload {
        guard request["active"] as? Bool == true, let watch = request["watch"] as? Int,
              AXIsProcessTrusted(), !IsSecureEventInputEnabled(), !desktopIsLocked(),
              let work = (request["displayWorkAreas"] as? [Payload])?.compactMap(rect), !work.isEmpty,
              let exceptions = (request["passthroughRects"] as? [Payload])?.compactMap(rect), !exceptions.isEmpty
        else { stop(); return ["active": false] }
        if token != watch { stop() }
        token = watch
        areas.work = Array(work.prefix(16))
        areas.passthrough = Array(exceptions.prefix(4))
        // A growing panel can cover a stationary pointer without a mouseMoved event.
        if let last = areas.lastPick { _ = routesToOverlay(last) }
        expires = axNow() + 0.85
        if port != nil || drag != nil { return ["active": true] }
        let types: [CGEventType] = [.mouseMoved, .leftMouseDown, .leftMouseDragged, .leftMouseUp, .scrollWheel]
        let mask = types.reduce(CGEventMask(0)) { $0 | (1 << $1.rawValue) }
        guard let tap = CGEvent.tapCreate(tap: .cgSessionEventTap, place: .headInsertEventTap, options: .defaultTap,
                                           eventsOfInterest: mask, callback: { _, type, event, _ in
            ScreenHoverTap.shared.receive(type, event) ? nil : Unmanaged.passUnretained(event)
        }, userInfo: nil), let runSource = CFMachPortCreateRunLoopSource(nil, tap, 0) else {
            stop()
            return ["active": false]
        }
        port = tap
        source = runSource
        CFRunLoopAddSource(CFRunLoopGetMain(), runSource, .commonModes)
        CGEvent.tapEnable(tap: tap, enable: true)
        watchdog = Timer.scheduledTimer(withTimeInterval: 0.15, repeats: true) { [weak self] _ in
            guard let self else { return }
            if axNow() >= self.expires || IsSecureEventInputEnabled() || desktopIsLocked() {
                self.disable()
            }
        }
        return ["active": true]
    }

    private func detach() {
        if let port { CGEvent.tapEnable(tap: port, enable: false); CFMachPortInvalidate(port) }
        if let source { CFRunLoopRemoveSource(CFRunLoopGetMain(), source, .commonModes) }
        source = nil
        port = nil
        trailingPoint = nil
    }

    func stop() {
        detach()
        watchdog?.invalidate()
        watchdog = nil
        if let drag { NSEvent.removeMonitor(drag) }
        drag = nil
        start = nil
        areas = HoverTapAreas()
        token = 0
        expires = 0
    }

    private func disable() {
        emit("hoverTapDisabled", point: .zero)
        stop()
    }

    private func emit(_ name: String, point: CGPoint, phase: String = "", delta: Int64 = 0) {
        let watch = token
        output.async {
            sendHelperMessage(["event": name, "watch": watch, "phase": phase,
                               "x": point.x, "y": point.y, "deltaY": delta])
        }
    }

    private func hover(_ point: CGPoint) {
        let now = axNow()
        if now - lastHover >= 0.020 {
            trailingPoint = nil
            lastHover = now
            emit("tapHover", point: point)
        } else {
            let enqueue = trailingPoint == nil
            trailingPoint = point
            if enqueue {
                DispatchQueue.main.asyncAfter(deadline: .now() + 0.020) { [weak self] in
                    guard let self, let point = self.trailingPoint else { return }
                    self.trailingPoint = nil
                    self.hover(point)
                }
            }
        }
    }

    // The overlay takes over drawing after the threshold. AppKit may omit the up event
    // for a down swallowed by the tap, so follow only this drag until the button lifts.
    private func handOffDrag() {
        drag = NSEvent.addGlobalMonitorForEvents(matching: [.leftMouseDragged, .leftMouseUp]) { [weak self] event in
            guard let self, let point = event.cgEvent?.location, self.drag != nil else { return }
            if event.type == .leftMouseUp {
                self.start = nil
                self.emit("tapPointer", point: point, phase: "up")
                self.stop()
            } else {
                self.emit("tapPointer", point: point, phase: "drag")
            }
        }
        if drag != nil { detach() }
        else { disable() }
    }

    // Quartz event locations and Electron window bounds share global top-left coordinates.
    private func routesToOverlay(_ point: CGPoint) -> Bool {
        let route = areas.route(point)
        if route == .pick { return true }
        trailingPoint = nil
        if route == .leave { emit("tapLeave", point: point) }
        return false
    }

    private func receive(_ type: CGEventType, _ event: CGEvent) -> Bool {
        guard port != nil else { return false }
        if type == .tapDisabledByTimeout || type == .tapDisabledByUserInput || axNow() >= expires {
            DispatchQueue.main.async { self.disable() }
            return false
        }
        let point = event.location
        if type == .mouseMoved {
            if routesToOverlay(point) { hover(point) }
            return false
        }
        if type == .leftMouseDown || type == .scrollWheel {
            if type == .leftMouseDown { start = nil }
            guard routesToOverlay(point) else { return false }
            trailingPoint = nil
            if type == .scrollWheel {
                emit("tapPointer", point: point, phase: "scroll", delta: event.getIntegerValueField(.scrollWheelEventDeltaAxis1))
            } else {
                start = point
                emit("tapPointer", point: point, phase: "down")
            }
            return true
        }
        guard let origin = start else { return false }
        if type == .leftMouseDragged {
            emit("tapPointer", point: point, phase: "drag")
            if hypot(point.x - origin.x, point.y - origin.y) > 8 {
                DispatchQueue.main.async {
                    if self.start == origin && self.port != nil { self.handOffDrag() }
                }
            }
        } else if type == .leftMouseUp {
            start = nil
            emit("tapPointer", point: point, phase: "up")
        }
        return true
    }
}
