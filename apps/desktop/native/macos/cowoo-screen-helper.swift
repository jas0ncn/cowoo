import AppKit
import ApplicationServices
import Carbon
import ScreenCaptureKit

typealias Payload = [String: Any]

enum HelperError: Error {
    case invalidRequest, captureUnavailable
}

func rect(_ value: Any?) -> CGRect? {
    guard let data = value as? Payload,
          let x = data["x"] as? Double, let y = data["y"] as? Double,
          let width = data["width"] as? Double, let height = data["height"] as? Double,
          width > 0, height > 0 else { return nil }
    return CGRect(x: x, y: y, width: width, height: height)
}

func encodeRect(_ bounds: CGRect) -> Payload {
    ["x": bounds.minX, "y": bounds.minY, "width": bounds.width, "height": bounds.height]
}

func text(_ value: String?, max: Int) -> String? {
    guard let value = value?.trimmingCharacters(in: .whitespacesAndNewlines), !value.isEmpty else { return nil }
    return String(decoding: value.utf16.prefix(max), as: UTF16.self)
}

struct WindowTarget {
    let id: Int
    let pid: pid_t
    let name: String
    let bundle: String?
    let title: String?
    let bounds: CGRect

    func candidate(_ bounds: CGRect, mode: String, role: String? = nil, label: String? = nil) -> Payload {
        var payload: Payload = [
            "windowId": id, "pid": pid, "appName": name, "rect": encodeRect(bounds), "mode": mode
        ]
        payload["bundleId"] = bundle
        payload["windowTitle"] = title
        payload["elementRole"] = role
        payload["elementLabel"] = label
        return payload
    }
}

enum WindowHit {
    case external(WindowTarget), blockedSelf, none, unavailable
}

func desktopIsLocked() -> Bool {
    NSWorkspace.shared.frontmostApplication?.bundleIdentifier == "com.apple.loginwindow"
}

func topWindow(at point: CGPoint, display: CGRect, ignoring ids: Set<Int>, ownPids: Set<Int>,
               visibleSelection: CGRect? = nil) -> WindowHit {
    guard !desktopIsLocked(),
          let windows = CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID)
            as? [Payload] else { return .unavailable }
    var selectionObstructed = false
    for window in windows {
        guard let pid = window[kCGWindowOwnerPID as String] as? Int,
              let id = window[kCGWindowNumber as String] as? Int, !ids.contains(id),
              let layer = window[kCGWindowLayer as String] as? Int, layer >= 0,
              layer < 1000 || ownPids.contains(pid),
              (window[kCGWindowAlpha as String] as? Double ?? 0) > 0.01,
              let dictionary = window[kCGWindowBounds as String] as? [String: Any],
              let bounds = CGRect(dictionaryRepresentation: dictionary as CFDictionary),
              bounds.width >= 16, bounds.height >= 16,
              bounds.contains(point) || visibleSelection.map(bounds.intersects) == true else { continue }
        let application = NSRunningApplication(processIdentifier: pid_t(pid))
        if ownPids.contains(pid) { return .blockedSelf }
        if shouldSkipSystemOverlayWindow(bundleID: application?.bundleIdentifier, layer: layer,
                                         bounds: bounds, display: display,
                                         prohibited: application?.activationPolicy == .prohibited,
                                         regular: application?.activationPolicy == .regular) {
            continue
        }
        if !bounds.contains(point) {
            selectionObstructed = true
            continue
        }
        guard !selectionObstructed else { return .none }
        return .external(WindowTarget(
            id: id, pid: pid_t(pid),
            name: text(application?.localizedName ?? window[kCGWindowOwnerName as String] as? String, max: 120) ?? "Screen",
            bundle: text(application?.bundleIdentifier, max: 200),
            title: text(window[kCGWindowName as String] as? String, max: 240),
            bounds: bounds
        ))
    }
    return .none
}

private let engine = ScreenSelectionEngine()

func candidates(at point: CGPoint, window: WindowTarget, display: CGRect, windowOnly: Bool, allowVision: Bool) -> Payload {
    let outer = window.bounds.intersection(display)
    let key = SnapWindowKey(id: window.id, pid: window.pid)
    let hit = windowOnly ? .empty : engine.hit(key: key, bundle: window.bundle, point: point,
                                               bounds: window.bounds, display: display, allowVision: allowVision)
    let canLabel = !IsSecureEventInputEnabled()
    var candidates = hit.indices.map { index in
        let item = hit.nodes[index].geometry
        var candidate = window.candidate(item.bounds, mode: "element", role: item.role,
                                         label: canLabel ? hit.labels[index]?.nilIfEmpty : nil)
        candidate["visualFingerprint"] = hit.visualFingerprints[index]
        return candidate
    }
    candidates.append(window.candidate(outer, mode: "window"))
    return ["candidates": candidates, "defaultIndex": hit.defaultIndex,
            "scores": hit.scores + [0], "refine": hit.refine, "blockedSelf": false]
}

func visibleContext(node: AXUIElement, selection: CGRect, ancestors: ArraySlice<AXUIElement>) -> Payload {
    guard !IsSecureEventInputEnabled(), !ancestors.contains(where: secure) else {
        return ["redactedSensitive": true]
    }
    var queue: [(AXUIElement, Int)] = [(node, 0)]
    var index = 0
    var bytes = 0
    var parts: [String] = []
    var redacted = false
    let deadline = ProcessInfo.processInfo.systemUptime + 0.24
    while index < queue.count, index < 80, bytes < 4096, ProcessInfo.processInfo.systemUptime < deadline {
        let (element, depth) = queue[index]
        index += 1
        if IsSecureEventInputEnabled() { return ["redactedSensitive": true] }
        if secure(element) {
            redacted = true
            continue
        }
        let hidden = (attribute(element, "AXHidden") as? Bool) == true
        if hidden { continue }
        if attribute(element, kAXRoleAttribute) != nil,
           let bounds = frame(element), !bounds.isEmpty, selection.insetBy(dx: -1, dy: -1).contains(bounds) {
            for key in [kAXTitleAttribute, kAXDescriptionAttribute, kAXValueAttribute] {
                if IsSecureEventInputEnabled() { return ["redactedSensitive": true] }
                guard let value = attribute(element, key) as? String,
                      let cleaned = value.components(separatedBy: .controlCharacters).joined(separator: " ")
                        .trimmingCharacters(in: .whitespacesAndNewlines).nilIfEmpty,
                      cleaned != parts.last else { continue }
                let available = 4096 - bytes - (parts.isEmpty ? 0 : 1)
                if available <= 0 { break }
                var clipped = ""
                var length = 0
                for scalar in cleaned.unicodeScalars {
                    let size = scalar.utf8.count
                    if length + size > available { break }
                    clipped.unicodeScalars.append(scalar)
                    length += size
                }
                if !clipped.isEmpty {
                    bytes += length + (parts.isEmpty ? 0 : 1)
                    parts.append(clipped)
                }
            }
        }
        if depth < 6, queue.count < 80 {
            let children = attribute(element, kAXChildrenAttribute) as? [AXUIElement] ?? []
            queue.append(contentsOf: children.prefix(80 - queue.count).map { ($0, depth + 1) })
        }
    }
    if IsSecureEventInputEnabled() { return ["redactedSensitive": true] }
    var result: Payload = ["redactedSensitive": redacted]
    if !parts.isEmpty { result["visibleText"] = parts.joined(separator: "\n") }
    result["elementLabel"] = safeAXSummary(
        node, ancestors: ancestors, deadline: ProcessInfo.processInfo.systemUptime + 0.045
    )
    if IsSecureEventInputEnabled() { return ["redactedSensitive": true] }
    return result
}

extension String {
    var nilIfEmpty: String? { isEmpty ? nil : self }
}

@available(macOS 14.0, *)
func capture(displayBounds: CGRect, selection: CGRect, excluded: Set<Int>) async throws -> Payload {
    guard !desktopIsLocked(), CGPreflightScreenCaptureAccess() else { throw HelperError.captureUnavailable }
    let content = try await SCShareableContent.excludingDesktopWindows(false, onScreenWindowsOnly: true)
    guard let display = content.displays.first(where: { sameBounds(CGDisplayBounds($0.displayID), displayBounds) }) else {
        throw HelperError.captureUnavailable
    }
    let filter = SCContentFilter(display: display, excludingApplications: content.applications.filter {
        excluded.contains(Int($0.processID))
    }, exceptingWindows: [])
    let config = SCStreamConfiguration()
    config.sourceRect = selection.offsetBy(dx: -displayBounds.minX, dy: -displayBounds.minY)
    let pixelsWide = CGDisplayCopyDisplayMode(display.displayID)?.pixelWidth ?? CGDisplayPixelsWide(display.displayID)
    let pixelsPerPoint = Double(pixelsWide) / displayBounds.width
    let scale = min(pixelsPerPoint, 2048 / max(selection.width, selection.height))
    config.width = max(1, Int((selection.width * scale).rounded()))
    config.height = max(1, Int((selection.height * scale).rounded()))
    config.showsCursor = false
    let image = try await SCScreenshotManager.captureImage(contentFilter: filter, configuration: config)
    guard !desktopIsLocked() else { throw HelperError.captureUnavailable }
    return try encodeCapture(image)
}

func encodeCapture(_ image: CGImage) throws -> Payload {
    let bitmap = NSBitmapImageRep(cgImage: image)
    let limit = 4 * 1024 * 1024
    if let png = bitmap.representation(using: .png, properties: [:]), png.count < limit {
        return ["image": png.base64EncodedString(), "mimeType": "image/png"]
    }
    for compression in [0.88, 0.7, 0.5] {
        if let jpeg = bitmap.representation(using: .jpeg, properties: [.compressionFactor: compression]), jpeg.count < limit {
            return ["image": jpeg.base64EncodedString(), "mimeType": "image/jpeg"]
        }
    }
    throw HelperError.captureUnavailable
}

// Requests are processed serially by the helper's NDJSON loop.
private var scrollSession: Any?

@available(macOS 14.0, *)
private func handleScroll(_ command: String, _ request: Payload, _ excluded: Set<Int>) async throws -> Payload {
    switch command {
    case "scrollCaptureStart":
        scrollSession = nil
        let session = try await ScreenScrollCapture.start(request, excluded: excluded)
        scrollSession = session
        return session.initialSample
    case "scrollCaptureCancel":
        scrollSession = nil
        return [:]
    case "scrollCaptureStep", "scrollCaptureFinish":
        guard let session = scrollSession as? ScreenScrollCapture else { throw HelperError.invalidRequest }
        do {
            if command == "scrollCaptureStep" { return try await session.step() }
            let result = try await session.finish(allowPartial: request["allowPartial"] as? Bool == true)
            if result["progress"] == nil { scrollSession = nil }
            return result
        } catch {
            scrollSession = nil
            throw error
        }
    default:
        throw HelperError.invalidRequest
    }
}

func handle(_ request: Payload) async throws -> Payload {
    let excluded = Set(request["excludePids"] as? [Int] ?? []).union([Int(getpid())])
    switch request["command"] as? String {
    case "hoverTap":
        return await ScreenHoverTap.shared.configure(request)
    case "ping":
        return [:]
    case "windowOnScreen":
        return ["onScreen": try windowOnScreen(request)]
    case "behindAnchor", "checkSelfAtCenter":
        return try mainWindowOrder(request)
    case "activateBehindApp":
        return try await activateBehindApp(request)
    case "watchDesktopClick":
        return await DesktopClickMonitor.watch(request)
    case "clearCache":
        await DesktopClickMonitor.stop()
        scrollSession = nil
        engine.clear()
        return [:]
    case "checkPermissions":
        return ["accessibility": AXIsProcessTrusted(), "screenRecording": CGPreflightScreenCaptureAccess()]
    case "appIcon":
        guard let pid = request["pid"] as? Int32,
              let image = NSRunningApplication(processIdentifier: pid)?.icon else { return [:] }
        let icon = NSImage(size: NSSize(width: 32, height: 32), flipped: false) { rect in
            image.draw(in: rect)
            return true
        }
        guard let tiff = icon.tiffRepresentation,
              let png = NSBitmapImageRep(data: tiff)?.representation(using: .png, properties: [:]),
              png.count < 512 * 1024 else { return [:] }
        return ["image": png.base64EncodedString()]
    case "scrollCaptureStart", "scrollCaptureStep", "scrollCaptureFinish", "scrollCaptureCancel":
        guard #available(macOS 14.0, *), let command = request["command"] as? String else {
            throw HelperError.captureUnavailable
        }
        return try await handleScroll(command, request, excluded)
    case "capture":
        guard #available(macOS 14.0, *),
              let display = rect(request["display"]), let selection = rect(request["rect"]),
              display.contains(selection) else { throw HelperError.captureUnavailable }
        return try await capture(displayBounds: display, selection: selection, excluded: excluded)
    case "hitTest", "extract", "warmUp":
        guard let point = request["point"] as? Payload, let x = point["x"] as? Double,
              let y = point["y"] as? Double, let display = rect(request["display"]) else { throw HelperError.invalidRequest }
        let location = CGPoint(x: x, y: y)
        let ownPids = Set(request["ownPids"] as? [Int] ?? []).union([Int(getpid())])
        let ignored = Set(request["ignoreWindowIds"] as? [Int] ?? [])
        let result = topWindow(at: location, display: display, ignoring: ignored, ownPids: ownPids)
        if desktopIsLocked() {
            engine.clear()
            return request["command"] as? String == "extract" ? ["targetGone": true] : ["candidates": [], "unavailable": true]
        }
        if request["command"] as? String == "warmUp" {
            if case .external(let window) = result {
                engine.warm(SnapWindowKey(id: window.id, pid: window.pid), bundle: window.bundle)
            }
            return [:]
        }
        if request["command"] as? String == "hitTest" {
            if case .unavailable = result { throw HelperError.captureUnavailable }
            if case .blockedSelf = result {
                engine.leaveWindow()
                return ["blockedSelf": true, "candidates": []]
            }
            guard case .external(let window) = result else {
                engine.leaveWindow()
                return ["blockedSelf": false, "candidates": []]
            }
            return candidates(at: location, window: window, display: display,
                              windowOnly: request["windowOnly"] as? Bool ?? false,
                              allowVision: request["allowVision"] as? Bool ?? false)
        }
        guard case .external(let window) = result, window.id == request["windowId"] as? Int,
              let selection = rect(request["rect"]) else { return ["targetGone": true] }
        if request["mode"] as? String == "window" {
            return sameBounds(window.bounds.intersection(display), selection) ? [:] : ["targetGone": true]
        }
        let key = SnapWindowKey(id: window.id, pid: window.pid)
        if request["elementRole"] as? String == "VisualBlock" || request["visualFingerprint"] != nil {
            guard #available(macOS 14.0, *), let fingerprint = request["visualFingerprint"] as? String,
                  let image = await engine.captureVerifiedVisual(key: key, point: location, selection: selection,
                                                                 window: window.bounds, display: display,
                                                                 fingerprint: fingerprint, active: {
                guard case .external(let current) = topWindow(at: location, display: display, ignoring: ignored,
                                                             ownPids: ownPids, visibleSelection: selection) else { return false }
                return current.id == key.id && current.pid == key.pid && sameBounds(current.bounds, window.bounds, slop: 2)
            }), !IsSecureEventInputEnabled(), !desktopIsLocked() else { return ["targetGone": true] }
            return ["capture": try encodeCapture(image)]
        }
        if IsSecureEventInputEnabled() { return ["redactedSensitive": true] }
        guard let matched = engine.verifiedNode(key: key, point: location, window: window.bounds,
                                               selection: selection, display: display) else { return ["targetGone": true] }
        return visibleContext(node: matched.0, selection: selection, ancestors: matched.1[...])
    default:
        throw HelperError.invalidRequest
    }
}
