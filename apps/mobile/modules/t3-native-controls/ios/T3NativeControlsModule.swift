import ExpoModulesCore
import Security
import UIKit

public final class T3NativeControlsModule: Module {
  public func definition() -> ModuleDefinition {
    Name("T3NativeControls")

    Function("getShowcasePairingUrl") {
      let arguments = ProcessInfo.processInfo.arguments
      guard
        let flagIndex = arguments.firstIndex(of: "--showcasePairingUrl"),
        arguments.indices.contains(flagIndex + 1)
      else {
        return nil as String?
      }
      return arguments[flagIndex + 1]
    }

    Function("getShowcaseScene") { () -> String? in
      let scenePath = NSHomeDirectory() + "/Library/Caches/T3ShowcaseScene"
      if let storedScene = try? String(contentsOfFile: scenePath, encoding: .utf8)
        .trimmingCharacters(in: .whitespacesAndNewlines), !storedScene.isEmpty {
        return storedScene
      }
      let arguments = ProcessInfo.processInfo.arguments
      guard
        let flagIndex = arguments.firstIndex(of: "--showcaseScene"),
        arguments.indices.contains(flagIndex + 1)
      else {
        return nil as String?
      }
      return arguments[flagIndex + 1]
    }

    // The palette is fixed for the whole capture, so it only ever arrives as a
    // launch argument — unlike the scene, which the runner rewrites in place.
    Function("getShowcaseTheme") { () -> String? in
      let arguments = ProcessInfo.processInfo.arguments
      guard
        let flagIndex = arguments.firstIndex(of: "--showcaseTheme"),
        arguments.indices.contains(flagIndex + 1)
      else {
        return nil as String?
      }
      return arguments[flagIndex + 1]
    }

    Function("getShowcaseOrientation") { () -> String? in
      let arguments = ProcessInfo.processInfo.arguments
      guard
        let flagIndex = arguments.firstIndex(of: "--showcaseOrientation"),
        arguments.indices.contains(flagIndex + 1)
      else {
        return nil as String?
      }
      return arguments[flagIndex + 1]
    }

    // Rotates the interface without Simulator menu UI scripting, which CI
    // runners cannot perform (osascript is denied Accessibility access there).
    AsyncFunction("applyShowcaseOrientation") { (orientation: String) in
      guard #available(iOS 16.0, *) else { return }
      let mask: UIInterfaceOrientationMask = orientation == "landscape" ? .landscapeRight : .portrait
      for case let windowScene as UIWindowScene in UIApplication.shared.connectedScenes {
        windowScene.requestGeometryUpdate(.iOS(interfaceOrientations: mask)) { error in
          NSLog("T3NativeControls applyShowcaseOrientation(\(orientation)) failed: \(error)")
        }
        for window in windowScene.windows {
          window.rootViewController?.setNeedsUpdateOfSupportedInterfaceOrientations()
        }
      }
    }.runOnQueue(.main)

    // The geometry request above can fail transiently (for example before the
    // scene is foreground-active), so callers poll this until it settles.
    // Screen bounds — not the scene's interface orientation — decide the
    // answer because they match the captured framebuffer: with iPadOS
    // windowing active, a floating landscape window still reports a portrait
    // screen, and screenshots would come out portrait.
    AsyncFunction("getInterfaceOrientation") { () -> String in
      guard
        let windowScene = UIApplication.shared.connectedScenes
          .compactMap({ $0 as? UIWindowScene })
          .first
      else {
        return "unknown"
      }
      let bounds = windowScene.screen.coordinateSpace.bounds
      return bounds.width > bounds.height ? "landscape" : "portrait"
    }.runOnQueue(.main)

    Function("prepareShowcaseCapture") {
      for itemClass in [kSecClassGenericPassword, kSecClassInternetPassword] {
        SecItemDelete([kSecClass as String: itemClass] as CFDictionary)
      }
    }

    Function("markShowcaseReady") { (scene: String) in
      let readyPath = NSHomeDirectory() + "/Library/Caches/T3ShowcaseReadyScene"
      try? scene.write(toFile: readyPath, atomically: true, encoding: .utf8)
    }

    // App feedback: a shake or a user screenshot asks JS to offer the feedback
    // sheet, and captureScreen snapshots the key window for it.
    Events("onDeviceShake", "onUserScreenshot")

    OnStartObserving {
      T3DeviceShake.install()
      self.stopObservingFeedbackTriggers()
      let center = NotificationCenter.default
      self.feedbackObservers = [
        center.addObserver(forName: T3DeviceShake.notification, object: nil, queue: .main) {
          [weak self] _ in
          self?.sendEvent("onDeviceShake", [:])
        },
        center.addObserver(
          forName: UIApplication.userDidTakeScreenshotNotification,
          object: nil,
          queue: .main
        ) { [weak self] _ in
          self?.sendEvent("onUserScreenshot", [:])
        },
      ]
    }

    OnStopObserving {
      self.stopObservingFeedbackTriggers()
    }

    AsyncFunction("captureScreen") { () throws -> [String: Any] in
      try T3ScreenCapture.captureKeyWindow()
    }.runOnQueue(.main)
  }

  private var feedbackObservers: [NSObjectProtocol] = []

  private func stopObservingFeedbackTriggers() {
    for observer in feedbackObservers {
      NotificationCenter.default.removeObserver(observer)
    }
    feedbackObservers = []
  }
}

/// iOS delivers shake motions only to responders, so UIWindow's
/// `motionEnded(_:with:)` is replaced once to announce them, then hands the
/// event to the implementation it replaced. That call keeps the real selector:
/// UIResponder's default passes the message up the responder chain by its
/// selector, so a renamed one would reach a scene that doesn't know it and
/// crash. React Native's dev menu, which hooks the same method, keeps working.
enum T3DeviceShake {
  static let notification = Notification.Name("T3DeviceShakeNotification")

  private typealias MotionEnded = @convention(c) (
    AnyObject, Selector, UIEvent.EventSubtype, UIEvent?
  ) -> Void

  private static let installOnce: Void = {
    let selector = #selector(UIResponder.motionEnded(_:with:))
    guard let method = class_getInstanceMethod(UIWindow.self, selector) else { return }
    // UIWindow's own implementation if something already hooked it, otherwise UIResponder's.
    let previous = unsafeBitCast(method_getImplementation(method), to: MotionEnded.self)
    let hook: @convention(block) (UIWindow, UIEvent.EventSubtype, UIEvent?) -> Void = {
      window, motion, event in
      if motion == .motionShake {
        NotificationCenter.default.post(name: notification, object: window)
      }
      previous(window, selector, motion, event)
    }
    let implementation = imp_implementationWithBlock(hook)
    // Added on UIWindow so other responders keep UIResponder's behavior untouched.
    if !class_addMethod(UIWindow.self, selector, implementation, method_getTypeEncoding(method)) {
      method_setImplementation(method, implementation)
    }
  }()

  static func install() {
    _ = installOnce
  }
}

final class T3ScreenCaptureException: Exception {
  override var reason: String {
    "The screen could not be captured."
  }
}

/// Renders the key window to a JPEG in the caches directory.
enum T3ScreenCapture {
  /// Attachments are limited to 10 MB; stay safely below it.
  private static let maxBytes = 9_000_000
  private static let directoryName = "t3-feedback"

  static func captureKeyWindow() throws -> [String: Any] {
    let windows = UIApplication.shared.connectedScenes
      .compactMap { $0 as? UIWindowScene }
      .flatMap { $0.windows }
    guard let window = windows.first(where: { $0.isKeyWindow }) ?? windows.first else {
      throw T3ScreenCaptureException()
    }
    let format = UIGraphicsImageRendererFormat(for: window.traitCollection)
    let renderer = UIGraphicsImageRenderer(bounds: window.bounds, format: format)
    let image = renderer.image { _ in
      _ = window.drawHierarchy(in: window.bounds, afterScreenUpdates: false)
    }
    var quality: CGFloat = 0.8
    guard var data = image.jpegData(compressionQuality: quality) else {
      throw T3ScreenCaptureException()
    }
    while data.count > maxBytes && quality > 0.3 {
      quality -= 0.2
      guard let smaller = image.jpegData(compressionQuality: quality) else { break }
      data = smaller
    }

    let fileManager = FileManager.default
    guard
      let caches = fileManager.urls(for: .cachesDirectory, in: .userDomainMask).first
    else {
      throw T3ScreenCaptureException()
    }
    let directory = caches.appendingPathComponent(directoryName, isDirectory: true)
    // Only the latest capture is ever offered, so older ones are dropped.
    try? fileManager.removeItem(at: directory)
    do {
      try fileManager.createDirectory(at: directory, withIntermediateDirectories: true)
      let file = directory.appendingPathComponent("screen-\(UUID().uuidString).jpg")
      try data.write(to: file, options: .atomic)
      return [
        "uri": file.absoluteString,
        "width": Int((image.size.width * image.scale).rounded()),
        "height": Int((image.size.height * image.scale).rounded()),
      ]
    } catch {
      throw T3ScreenCaptureException()
    }
  }
}
