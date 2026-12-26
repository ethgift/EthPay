import CloudKit
import ExpoModulesCore
import Foundation

/// The owner's iCloud, for the encrypted backup (M1-7, screen 6-3). See CloudBackupStore.
///
/// A build with no iCloud container says so and never touches CloudKit: making a CKContainer in an app without the
/// iCloud entitlement stops the app. The container's name is written into Info.plist (`EthPayCloudContainer`) by the
/// app config next to the entitlement itself (app.config.js), so the one is there exactly when the other is.
///
/// Written 2026-12-17 before the Apple Developer Program membership was there: CloudBackupStore was type-checked
/// against the macOS SDK (the same CloudKit calls), this file not at all, and neither has run on a device.
public class EthpayCloudModule: Module {
  private static let containerKey = "EthPayCloudContainer"

  private static var containerName: String? {
    guard let name = Bundle.main.object(forInfoDictionaryKey: containerKey) as? String, name.hasPrefix("iCloud.") else { return nil }
    return name
  }

  /// A rejected call: `code` is one of the JS side's codes (modules/ethpay-cloud/src/EthpayCloud.types.ts).
  private static func exception(_ failure: CloudBackupFailure) -> Exception {
    return Exception(name: "CloudBackupException", description: "iCloud: \(failure.rawValue)", code: failure.rawValue)
  }

  private static func store() throws -> CloudBackupStore {
    guard let name = containerName else { throw exception(.setup) }
    return CloudBackupStore(container: CKContainer(identifier: name))
  }

  private static func entry(_ e: CloudBackupStore.Entry) -> [String: Any] {
    return ["id": e.id, "name": e.name, "at": e.at]
  }

  public func definition() -> ModuleDefinition {
    Name("EthpayCloud")

    Function("icloudAvailable") { () -> Bool in
      return Self.containerName != nil
    }

    AsyncFunction("icloudList") { () async throws -> [[String: Any]] in
      let store = try Self.store()
      do {
        return try await store.list().map(Self.entry)
      } catch {
        throw Self.exception(CloudBackupStore.failure(error))
      }
    }

    AsyncFunction("icloudSave") { (name: String, text: String) async throws -> [String: Any] in
      let store = try Self.store()
      do {
        return Self.entry(try await store.save(name: name, text: text))
      } catch {
        throw Self.exception(CloudBackupStore.failure(error))
      }
    }

    AsyncFunction("icloudRead") { (id: String) async throws -> String in
      let store = try Self.store()
      do {
        return try await store.read(id: id)
      } catch {
        throw Self.exception(CloudBackupStore.failure(error))
      }
    }

    AsyncFunction("icloudRemove") { (id: String) async throws in
      let store = try Self.store()
      do {
        try await store.remove(id: id)
      } catch {
        throw Self.exception(CloudBackupStore.failure(error))
      }
    }
  }
}
