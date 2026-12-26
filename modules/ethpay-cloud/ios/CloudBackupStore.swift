import CloudKit
import Foundation

/// Why a call to iCloud did not do what was asked. The raw values are the codes the JS side knows
/// (modules/ethpay-cloud/src/EthpayCloud.types.ts).
enum CloudBackupFailure: String, Error {
  case noAccount = "no-account"
  /// Signed in, but Apple wants the account checked in the Settings app before iCloud is used.
  case accountCheck = "account-check"
  case unavailable
  case setup
  case offline
  case full
  case notFound = "not-found"
  case failed
}

/// The encrypted backups of secret phrases in the owner's iCloud (M1-7, screen 6-3).
///
/// They are records in the owner's private database of the app's own container, in a zone of their own. Nobody
/// else's account reads a private database, the operator's included, and the records are not among the owner's
/// files. A save returns once iCloud's server has the record, so "saved" is said only then (the reason CloudKit is
/// used and not the key-value store or a file in iCloud Drive, whose upload happens some time later).
///
/// What is kept is the text the app made (already encrypted with the owner's password) and the file's name.
struct CloudBackupStore {
  static let recordType = "EthPayBackup"
  static let zoneName = "EthPayBackups"
  /// Far above any backup (about 600 bytes): the same limit as the JS side's MAX_BACKUP_BYTES.
  static let maxBytes = 4096

  let container: CKContainer
  private var database: CKDatabase { container.privateCloudDatabase }
  private var zoneID: CKRecordZone.ID { CKRecordZone.ID(zoneName: Self.zoneName, ownerName: CKCurrentUserDefaultName) }

  struct Entry {
    let id: String
    let name: String
    let at: Double
  }

  /// Signed in to iCloud, and iCloud usable by this app; throws otherwise.
  private func ready() async throws {
    let status: CKAccountStatus
    do {
      status = try await container.accountStatus()
    } catch {
      throw Self.failure(error)
    }
    switch status {
    case .available:
      return
    case .noAccount:
      throw CloudBackupFailure.noAccount
    case .temporarilyUnavailable:
      throw CloudBackupFailure.accountCheck
    case .couldNotDetermine:
      // Not known this time: to be tried again, not a phone without iCloud (audit A4-I67).
      throw CloudBackupFailure.failed
    case .restricted:
      throw CloudBackupFailure.unavailable
    @unknown default:
      throw CloudBackupFailure.unavailable
    }
  }

  func list() async throws -> [Entry] {
    try await ready()
    var entries: [Entry] = []
    var token: CKServerChangeToken?
    do {
      // Everything in the zone, without a query (a query would need an index set up in the CloudKit console).
      while true {
        let page = try await database.recordZoneChanges(inZoneWith: zoneID, since: token)
        for (_, result) in page.modificationResultsByID {
          // One that could not be read fails the whole list (the catch below): "no backup here", or "the earlier one is
          // gone", is never said over it (audit A4-I202). Only a record of another kind is passed over.
          guard let entry = Self.entry(try result.get().record) else { continue }
          entries.append(entry)
        }
        token = page.changeToken
        if !page.moreComing { break }
      }
    } catch let error as CKError where error.code == .zoneNotFound || error.code == .userDeletedZone {
      // Nothing was ever saved from this account.
      return []
    } catch {
      throw Self.failure(error)
    }
    return entries.sorted { $0.at > $1.at }
  }

  func save(name: String, text: String) async throws -> Entry {
    guard text.utf8.count <= Self.maxBytes else { throw CloudBackupFailure.failed }
    try await ready()
    do {
      // Saving a zone that is already there changes nothing.
      _ = try await database.save(CKRecordZone(zoneID: zoneID))
      let record = CKRecord(recordType: Self.recordType, recordID: CKRecord.ID(recordName: UUID().uuidString, zoneID: zoneID))
      record["name"] = name as CKRecordValue
      record["text"] = text as CKRecordValue
      let saved = try await database.save(record)
      guard let entry = Self.entry(saved) else { throw CloudBackupFailure.failed }
      return entry
    } catch let failure as CloudBackupFailure {
      throw failure
    } catch {
      throw Self.failure(error)
    }
  }

  func read(id: String) async throws -> String {
    try await ready()
    do {
      let record = try await database.record(for: CKRecord.ID(recordName: id, zoneID: zoneID))
      guard record.recordType == Self.recordType, let text = record["text"] as? String, text.utf8.count <= Self.maxBytes else {
        throw CloudBackupFailure.notFound
      }
      return text
    } catch let failure as CloudBackupFailure {
      throw failure
    } catch {
      throw Self.failure(error)
    }
  }

  func remove(id: String) async throws {
    try await ready()
    do {
      _ = try await database.deleteRecord(withID: CKRecord.ID(recordName: id, zoneID: zoneID))
    } catch let error as CKError where error.code == .unknownItem {
      // Already gone.
      return
    } catch {
      throw Self.failure(error)
    }
  }

  private static func entry(_ record: CKRecord) -> Entry? {
    guard record.recordType == recordType, let name = record["name"] as? String else { return nil }
    let at = (record.modificationDate ?? record.creationDate)?.timeIntervalSince1970 ?? 0
    return Entry(id: record.recordID.recordName, name: name, at: (at * 1000).rounded())
  }

  static func failure(_ error: Error) -> CloudBackupFailure {
    if let known = error as? CloudBackupFailure { return known }
    guard let ck = error as? CKError else { return .failed }
    switch ck.code {
    case .notAuthenticated:
      return .noAccount
    case .networkUnavailable, .networkFailure:
      return .offline
    // iCloud is there and busy, or stopped for now: wait a little, not "go where the signal is good".
    case .serviceUnavailable, .requestRateLimited, .zoneBusy:
      return .failed
    case .quotaExceeded:
      return .full
    case .unknownItem, .zoneNotFound, .userDeletedZone:
      return .notFound
    case .missingEntitlement, .badContainer, .permissionFailure:
      return .setup
    case .accountTemporarilyUnavailable:
      return .accountCheck
    case .managedAccountRestricted:
      return .unavailable
    default:
      return .failed
    }
  }
}
