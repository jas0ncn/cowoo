import AppKit
import CoreGraphics

private let outputLock = NSLock()

func sendHelperMessage(_ message: Payload) {
    guard var data = try? JSONSerialization.data(withJSONObject: message) else { return }
    data.append(10)
    outputLock.lock()
    defer { outputLock.unlock() }
    FileHandle.standardOutput.write(data)
}

#if !SCREEN_HELPER_TEST
// A synchronous stdin read must never block the AppKit event loop.
@main
struct ScreenHelper {
    @MainActor static func main() {
        let app = NSApplication.shared
        app.setActivationPolicy(.prohibited)
        Task.detached {
            while let line = readLine() {
                guard let request = (try? JSONSerialization.jsonObject(with: Data(line.utf8))) as? Payload,
                      let id = request["id"] as? Int else { continue }
                do {
                    sendHelperMessage(["id": id, "data": try await handle(request)])
                } catch {
                    sendHelperMessage(["id": id, "error": "unavailable"])
                }
            }
            await DesktopClickMonitor.stop()
            await MainActor.run { ScreenHoverTap.shared.stop() }
            exit(0)
        }
        app.run()
    }
}

#endif

@MainActor
enum DesktopClickMonitor {
    private static var monitor: Any?

    static func stop() {
        if let monitor { NSEvent.removeMonitor(monitor) }
        monitor = nil
    }

    static func watch(_ request: Payload) -> Payload {
        stop()
        guard request["active"] as? Bool == true, let id = request["id"] as? Int else {
            return ["active": false]
        }
        let own = Set(request["ownPids"] as? [Int] ?? []).union([Int(getpid())])
        let ignored = Set(request["ignoreWindowIds"] as? [Int] ?? [])
        monitor = NSEvent.addGlobalMonitorForEvents(matching: .leftMouseDown) { _ in
            let mouse = NSEvent.mouseLocation
            guard let display = NSScreen.screens.first(where: { $0.frame.contains(mouse) }),
                  display.visibleFrame.contains(mouse), !desktopIsLocked() else { return }
            let height = CGDisplayBounds(CGMainDisplayID()).height
            let point = CGPoint(x: mouse.x, y: height - mouse.y)
            let frame = display.frame
            let quartz = CGRect(x: frame.minX, y: height - frame.maxY, width: frame.width, height: frame.height)
            guard case .none = topWindow(at: point, display: quartz, ignoring: ignored, ownPids: own) else { return }
            sendHelperMessage(["event": "desktopBlankClick", "watch": id, "x": point.x, "y": point.y])
        }
        return ["active": monitor != nil]
    }
}

struct DesktopLayer {
    let id: Int
    let pid: Int
    let level: Int
    let bounds: CGRect

    init?(_ info: Payload) {
        guard let id = info[kCGWindowNumber as String] as? Int,
              let pid = info[kCGWindowOwnerPID as String] as? Int,
              let level = info[kCGWindowLayer as String] as? Int,
              let raw = info[kCGWindowBounds as String] as? [String: Any],
              let bounds = CGRect(dictionaryRepresentation: raw as CFDictionary),
              (info[kCGWindowAlpha as String] as? Double ?? 0) > 0.01,
              bounds.width >= 16, bounds.height >= 16 else { return nil }
        self.id = id
        self.pid = pid
        self.level = level
        self.bounds = bounds
    }
}

func windowOnScreen(
    _ request: Payload,
    in windows: [Payload]? = CGWindowListCopyWindowInfo(.optionOnScreenOnly, kCGNullWindowID) as? [Payload]
) throws -> Bool {
    guard let id = request["windowId"] as? Int, let pid = request["pid"] as? Int,
          let windows
    else { throw HelperError.invalidRequest }
    return windows.contains { item in
        item[kCGWindowNumber as String] as? Int == id && item[kCGWindowOwnerPID as String] as? Int == pid
    }
}

func mainWindowOrder(_ request: Payload) throws -> Payload {
    guard !desktopIsLocked(), let display = rect(request["display"]),
          let main = request["mainWindowId"] as? Int,
          let info = CGWindowListCopyWindowInfo(.optionOnScreenOnly, kCGNullWindowID) as? [Payload]
    else { throw HelperError.invalidRequest }
    let own = Set(request["ownPids"] as? [Int] ?? [])
    let windows = info.compactMap(DesktopLayer.init).filter { $0.bounds.intersects(display) }
    guard let index = windows.firstIndex(where: { $0.id == main && own.contains($0.pid) }) else {
        return ["onScreen": false]
    }
    if request["command"] as? String == "checkSelfAtCenter" {
        let center = CGPoint(x: display.midX, y: display.midY)
        let ignore = Set(request["ignoreWindowIds"] as? [Int] ?? [])
        let front = windows.first { $0.level == 0 && $0.bounds.contains(center) && !ignore.contains($0.id) }
        return ["onScreen": front?.id == main]
    }
    var result: Payload = ["onScreen": true]
    let desktop = Int(CGWindowLevelForKey(.desktopWindow))
    let behind = windows.dropFirst(index + 1)
    result["desktopWindowId"] = behind.first {
        $0.level <= desktop && $0.bounds.insetBy(dx: -1, dy: -1).contains(display)
    }?.id
    result["topExternalBehindPid"] = behind.first {
        $0.level == 0 && !own.contains($0.pid) &&
        NSRunningApplication(processIdentifier: pid_t($0.pid))?.activationPolicy == .regular
    }?.pid
    return result
}

@MainActor
func activateBehindApp(_ request: Payload) async throws -> Payload {
    guard !desktopIsLocked(), let pid = request["pid"] as? Int32,
          let app = NSRunningApplication(processIdentifier: pid), app.activationPolicy == .regular,
          !app.isHidden else { throw HelperError.invalidRequest }
    guard app.activate(options: []) else { return ["activated": false] }
    // AppKit accepts activation before WindowServer reorders the app. Showing the panel
    // during that interval lets the new foreground app immediately take its focus.
    let deadline = ProcessInfo.processInfo.systemUptime + 0.18
    while ProcessInfo.processInfo.systemUptime < deadline {
        try await Task.sleep(nanoseconds: 12_000_000)
        guard app.isActive else { continue }
        if let main = request["mainWindowId"] as? Int, let bounds = rect(request["display"]),
           let windows = CGWindowListCopyWindowInfo(.optionOnScreenOnly, kCGNullWindowID) as? [Payload] {
            let first = windows.lazy.compactMap(DesktopLayer.init).first {
                $0.level == 0 && ($0.id == main || $0.pid == pid) && $0.bounds.intersects(bounds)
            }
            if first?.pid != Int(pid) { continue }
        }
        return ["activated": true]
    }
    return ["activated": app.isActive]
}
