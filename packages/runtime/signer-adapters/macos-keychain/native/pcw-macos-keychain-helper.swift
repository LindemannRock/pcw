/** @copyright Copyright (c) 2026 LindemannRock */
import CryptoKit
import Foundation
import Security

private let version = "1"
private let requestFormat = "proof-carrying-workflows.macos-keychain-helper-request"
private let responseFormat = "proof-carrying-workflows.macos-keychain-helper-response"
private let keyIdDomain = Data("proof-carrying-workflows\0ed25519-public-key-id\0v1\0".utf8)
private let pkcs8Prefix = Data([0x30, 0x2e, 0x02, 0x01, 0x00, 0x30, 0x05, 0x06, 0x03, 0x2b, 0x65, 0x70, 0x04, 0x22, 0x04, 0x20])
private let spkiPrefix = Data([0x30, 0x2a, 0x30, 0x05, 0x06, 0x03, 0x2b, 0x65, 0x70, 0x03, 0x21, 0x00])
private let safeIdentifier = try! NSRegularExpression(pattern: "^[A-Za-z0-9][A-Za-z0-9._:-]{0,159}$")
private let keyIdExpression = try! NSRegularExpression(pattern: "^ed25519:sha256:[0-9a-f]{64}$")

private enum HelperFailure: Error {
    case invalid
}

private func matches(_ expression: NSRegularExpression, _ value: String) -> Bool {
    let range = NSRange(value.startIndex..<value.endIndex, in: value)
    return expression.firstMatch(in: value, range: range)?.range == range
}

private func base64url(_ data: Data) -> String {
    return data.base64EncodedString()
        .replacingOccurrences(of: "+", with: "-")
        .replacingOccurrences(of: "/", with: "_")
        .replacingOccurrences(of: "=", with: "")
}

private func decodeBase64url(_ value: String) throws -> Data {
    if value.isEmpty || value.range(of: "^[A-Za-z0-9_-]+$", options: .regularExpression) == nil {
        throw HelperFailure.invalid
    }
    var encoded = value.replacingOccurrences(of: "-", with: "+").replacingOccurrences(of: "_", with: "/")
    encoded += String(repeating: "=", count: (4 - encoded.count % 4) % 4)
    guard let result = Data(base64Encoded: encoded), base64url(result) == value else {
        throw HelperFailure.invalid
    }
    return result
}

private func spki(_ publicKey: Curve25519.Signing.PublicKey) -> Data {
    return spkiPrefix + publicKey.rawRepresentation
}

private func keyId(_ publicKey: Curve25519.Signing.PublicKey) -> String {
    let digest = SHA256.hash(data: keyIdDomain + spki(publicKey))
    return "ed25519:sha256:" + digest.map { String(format: "%02x", $0) }.joined()
}

private func pkcs8(_ privateKey: Curve25519.Signing.PrivateKey) -> Data {
    return pkcs8Prefix + privateKey.rawRepresentation
}

private func privateKey(from bytes: Data) throws -> Curve25519.Signing.PrivateKey {
    guard bytes.count == pkcs8Prefix.count + 32, bytes.prefix(pkcs8Prefix.count) == pkcs8Prefix else {
        throw HelperFailure.invalid
    }
    return try Curve25519.Signing.PrivateKey(rawRepresentation: bytes.dropFirst(pkcs8Prefix.count))
}

private func itemQuery(service: String, account: String, expectedKeyId: String? = nil) -> [String: Any] {
    var query: [String: Any] = [
        kSecClass as String: kSecClassGenericPassword,
        kSecAttrService as String: service,
        kSecAttrAccount as String: account,
        kSecAttrSynchronizable as String: kCFBooleanFalse as Any,
    ]
    if let expectedKeyId {
        query[kSecAttrGeneric as String] = Data(expectedKeyId.utf8)
    }
    return query
}

private func loadKey(service: String, account: String, expectedKeyId: String) throws -> Curve25519.Signing.PrivateKey {
    var query = itemQuery(service: service, account: account, expectedKeyId: expectedKeyId)
    query[kSecReturnData as String] = kCFBooleanTrue
    query[kSecMatchLimit as String] = kSecMatchLimitOne
    var result: CFTypeRef?
    guard SecItemCopyMatching(query as CFDictionary, &result) == errSecSuccess, let bytes = result as? Data else {
        throw HelperFailure.invalid
    }
    return try privateKey(from: bytes)
}

private func addKey(_ key: Curve25519.Signing.PrivateKey, service: String, account: String) throws {
    var query = itemQuery(service: service, account: account, expectedKeyId: keyId(key.publicKey))
    query[kSecAttrLabel as String] = "Proof Carrying Workflows exportable Ed25519 pilot key"
    query[kSecAttrAccessible as String] = kSecAttrAccessibleWhenUnlockedThisDeviceOnly
    query[kSecValueData as String] = pkcs8(key)
    guard SecItemAdd(query as CFDictionary, nil) == errSecSuccess else {
        throw HelperFailure.invalid
    }
}

private func exactString(_ request: [String: Any], _ field: String) throws -> String {
    guard let value = request[field] as? String else { throw HelperFailure.invalid }
    return value
}

private func nullableString(_ request: [String: Any], _ field: String) throws -> String? {
    guard let value = request[field] else { throw HelperFailure.invalid }
    if value is NSNull { return nil }
    guard let string = value as? String else { throw HelperFailure.invalid }
    return string
}

private func response(outcome: String, key: Curve25519.Signing.PrivateKey, signature: Data? = nil) -> [String: Any] {
    return [
        "version": version,
        "format": responseFormat,
        "outcome": outcome,
        "keyId": keyId(key.publicKey),
        "publicKey": base64url(spki(key.publicKey)),
        "signature": signature.map(base64url) ?? NSNull(),
    ]
}

private func run() throws -> [String: Any] {
    let input = FileHandle.standardInput.readDataToEndOfFile()
    guard input.count > 0, input.count <= 16 * 1024 * 1024,
          let object = try JSONSerialization.jsonObject(with: input) as? [String: Any] else {
        throw HelperFailure.invalid
    }
    let fields = Set(["version", "format", "operation", "service", "account", "expectedKeyId", "privateKey", "message"])
    guard Set(object.keys) == fields,
          try exactString(object, "version") == version,
          try exactString(object, "format") == requestFormat else {
        throw HelperFailure.invalid
    }
    let operation = try exactString(object, "operation")
    let service = try exactString(object, "service")
    let account = try exactString(object, "account")
    let expectedKeyId = try nullableString(object, "expectedKeyId")
    let privateKeyValue = try nullableString(object, "privateKey")
    let message = try nullableString(object, "message")
    guard matches(safeIdentifier, service), matches(safeIdentifier, account),
          expectedKeyId == nil || matches(keyIdExpression, expectedKeyId!) else {
        throw HelperFailure.invalid
    }

    switch operation {
    case "create":
        guard expectedKeyId == nil, privateKeyValue == nil, message == nil else { throw HelperFailure.invalid }
        let key = Curve25519.Signing.PrivateKey()
        try addKey(key, service: service, account: account)
        return response(outcome: "created", key: key)
    case "import":
        guard let expectedKeyId, let privateKeyValue, message == nil else { throw HelperFailure.invalid }
        var bytes = try decodeBase64url(privateKeyValue)
        defer { bytes.resetBytes(in: 0..<bytes.count) }
        let key = try privateKey(from: bytes)
        guard keyId(key.publicKey) == expectedKeyId else { throw HelperFailure.invalid }
        try addKey(key, service: service, account: account)
        return response(outcome: "imported", key: key)
    case "inspect":
        guard let expectedKeyId, privateKeyValue == nil, message == nil else { throw HelperFailure.invalid }
        let key = try loadKey(service: service, account: account, expectedKeyId: expectedKeyId)
        guard keyId(key.publicKey) == expectedKeyId else { throw HelperFailure.invalid }
        return response(outcome: "inspected", key: key)
    case "sign":
        guard let expectedKeyId, privateKeyValue == nil, let message else { throw HelperFailure.invalid }
        let key = try loadKey(service: service, account: account, expectedKeyId: expectedKeyId)
        guard keyId(key.publicKey) == expectedKeyId else { throw HelperFailure.invalid }
        let signature = try key.signature(for: decodeBase64url(message))
        return response(outcome: "signed", key: key, signature: signature)
    case "delete":
        guard let expectedKeyId, privateKeyValue == nil, message == nil else { throw HelperFailure.invalid }
        let key = try loadKey(service: service, account: account, expectedKeyId: expectedKeyId)
        guard keyId(key.publicKey) == expectedKeyId,
              SecItemDelete(itemQuery(service: service, account: account, expectedKeyId: expectedKeyId) as CFDictionary) == errSecSuccess else {
            throw HelperFailure.invalid
        }
        var result: CFTypeRef?
        guard SecItemCopyMatching(itemQuery(service: service, account: account, expectedKeyId: expectedKeyId) as CFDictionary, &result) == errSecItemNotFound else {
            throw HelperFailure.invalid
        }
        return [
            "version": version,
            "format": responseFormat,
            "outcome": "deleted",
            "keyId": expectedKeyId,
            "publicKey": NSNull(),
            "signature": NSNull(),
        ]
    default:
        throw HelperFailure.invalid
    }
}

do {
    let output = try JSONSerialization.data(withJSONObject: run(), options: [.sortedKeys])
    FileHandle.standardOutput.write(output)
    FileHandle.standardOutput.write(Data([0x0a]))
} catch {
    exit(2)
}
