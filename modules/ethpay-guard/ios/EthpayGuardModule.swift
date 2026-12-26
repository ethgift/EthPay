import ExpoModulesCore
import Foundation
import LocalAuthentication

/// The clock the PIN wait, the auto-lock and the 24-hour window share (docs/security/fixes, D93).
///
/// `monotonicNow`: milliseconds since the phone started. CLOCK_MONOTONIC_RAW keeps counting while the phone sleeps
/// (CLOCK_UPTIME_RAW and mach_absolute_time stop), and setting the date or time does not move it. `boot` names that
/// start (kern.bootsessionuuid), so a reading from before a restart is never compared with one after it.
///
/// `onClockSet`: the date or time was set (NSSystemClockDidChange).
public class EthpayGuardModule: Module {
  private var clockObserver: NSObjectProtocol?

  private static let bootSession: String = {
    var size = 0
    guard sysctlbyname("kern.bootsessionuuid", nil, &size, nil, 0) == 0, size > 0 else { return "" }
    var buffer = [CChar](repeating: 0, count: size)
    guard sysctlbyname("kern.bootsessionuuid", &buffer, &size, nil, 0) == 0 else { return "" }
    let id = String(cString: buffer)
    return id.isEmpty ? "" : "i" + id
  }()

  public func definition() -> ModuleDefinition {
    Name("EthpayGuard")

    Events("onClockSet")

    Function("monotonicNow") { () -> [String: Any] in
      return ["boot": Self.bootSession, "ms": Double(clock_gettime_nsec_np(CLOCK_MONOTONIC_RAW)) / 1_000_000]
    }

    // A debug build is the development client (audit L35, A2-L70).
    Function("isDebuggableBuild") { () -> Bool in
      #if DEBUG
      return true
      #else
      return false
      #endif
    }

    // Whether the phone has a passcode (docs/DEVICE_LOCK.md 1.4): "none" only when iOS says exactly that.
    Function("getScreenLock") { () -> String in
      var error: NSError?
      if LAContext().canEvaluatePolicy(.deviceOwnerAuthentication, error: &error) { return "set" }
      let missing = error?.domain == LAError.errorDomain && error?.code == LAError.Code.passcodeNotSet.rawValue
      return missing ? "none" : "unknown"
    }

    OnStartObserving("onClockSet") {
      if self.clockObserver != nil { return }
      self.clockObserver = NotificationCenter.default.addObserver(
        forName: .NSSystemClockDidChange, object: nil, queue: .main
      ) { [weak self] _ in
        self?.sendEvent("onClockSet", [:])
      }
    }

    OnStopObserving("onClockSet") {
      self.stopClock()
    }

    OnDestroy {
      self.stopClock()
    }
  }

  private func stopClock() {
    if let observer = clockObserver {
      NotificationCenter.default.removeObserver(observer)
    }
    clockObserver = nil
  }
}
