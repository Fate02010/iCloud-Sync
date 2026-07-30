// CloudKit 桥接：封装 iCloud 认证、存储查询、session 管理。
//
// 对应设计文档 §12.1 / §12.3：
// - authenticate → 系统 iCloud 账户检测 + CloudKit auth
// - verify2FA → CloudKit 2FA flow
// - getStorageInfo → CloudKit container usage API
// - getSessionStatus / refreshSession → session 管理
//
// 系统 iCloud 账户检测使用 FileManager.ubiquityIdentityToken，
// 认证流程依赖 CloudKit 的账户状态 API。

import Foundation
import CloudKit

/// CloudKit / 系统 iCloud 桥接。
public enum CloudKitBridge {

    // MARK: - 系统账户检测

    /// 检测系统是否已登录 iCloud 账户。
    /// 对应设计文档 §1.6：读取系统 iCloud 登录状态。
    ///
    /// - Returns: (appleId, displayName) 或 nil（未登录）
    public static func getSystemiCloudAccount() -> (appleId: String, displayName: String)? {
        // FileManager.ubiquityIdentityToken 非 nil 表示已登录 iCloud
        guard FileManager.default.ubiquityIdentityToken != nil else {
            return nil
        }

        // 获取 Apple ID：通过 NSUbiquitousKeyValueStore 或 CKContainer
        // 注意：完整 Apple ID 需要用户确认权限，此处仅为结构占位
        let container = CKContainer.default()
        var appleId = ""
        var displayName = ""

        // CKContainer.fetchUserRecordID 获取用户记录 ID（非 Apple ID）
        // 真实 Apple ID 需要 accountStatus 回调中通过 CKAccountInfo 获取（iOS 16+）
        let group = DispatchGroup()
        group.enter()
        container.accountStatus { status, _ in
            switch status {
            case .available:
                // 已登录，但获取 Apple ID 需要额外权限
                appleId = "(system iCloud account)"
                displayName = "(system iCloud account)"
            case .noAccount, .couldNotDetermine, .temporarilyUnavailable, .restricted:
                appleId = ""
                displayName = ""
            @unknown default:
                appleId = ""
                displayName = ""
            }
            group.leave()
        }
        group.wait()

        if appleId.isEmpty {
            return nil
        }
        return (appleId, displayName)
    }

    // MARK: - 认证

    /// 系统 iCloud 账户检测 + CloudKit 认证。
    /// 对应设计文档 §12.3：authenticate | 系统 iCloud 账户检测 + CloudKit auth
    ///
    /// macOS 上优先使用系统已登录的 iCloud 账户，简化登录流程。
    /// 用户仍需输入密码 + 2FA 确认，但 Apple ID 自动填充。
    ///
    /// - Parameters:
    ///   - appleId: Apple ID（可由系统账户自动填充）
    ///   - password: 密码
    /// - Returns: 认证结果字典（对应 NativeAuthResult）
    public static func authenticate(
        appleId: String,
        password: String
    ) -> [String: Any] {
        // 1. 检查系统 iCloud 账户
        guard let systemAccount = getSystemiCloudAccount() else {
            return [
                "status": "not_authenticated",
                "errorCode": "auth:server_unavailable",
                "errorMessage": "No system iCloud account. Please sign in to iCloud in System Settings.",
            ]
        }

        // 2. CloudKit 容器认证
        let container = CKContainer.default()
        var authStatus: CKAccountStatus = .couldNotDetermine
        let group = DispatchGroup()
        group.enter()
        container.accountStatus { status, _ in
            authStatus = status
            group.leave()
        }
        group.wait()

        switch authStatus {
        case .available:
            // 系统已登录 iCloud，CloudKit 可用
            // 真实实现需要密码验证 + 2FA flow
            return [
                "status": "waiting_2fa",
                "accountId": systemAccount.appleId,
                "appleId": systemAccount.appleId,
                "displayName": systemAccount.displayName,
            ]
        case .noAccount:
            return [
                "status": "not_authenticated",
                "errorCode": "auth:server_unavailable",
                "errorMessage": "No iCloud account found.",
            ]
        case .temporarilyUnavailable:
            return [
                "status": "not_authenticated",
                "errorCode": "auth:server_unavailable",
                "errorMessage": "iCloud account temporarily unavailable.",
            ]
        case .couldNotDetermine:
            return [
                "status": "not_authenticated",
                "errorCode": "auth:server_unavailable",
                "errorMessage": "Could not determine iCloud account status.",
            ]
        case .restricted:
            return [
                "status": "not_authenticated",
                "errorCode": "auth:server_unavailable",
                "errorMessage": "iCloud account access restricted.",
            ]
        @unknown default:
            return [
                "status": "not_authenticated",
                "errorCode": "auth:server_unavailable",
                "errorMessage": "Unknown iCloud account status.",
            ]
        }
    }

    /// CloudKit 2FA 验证。
    /// 对应设计文档 §12.3：verify2FA | CloudKit 2FA flow
    public static func verify2FA(code: String) -> [String: Any] {
        // 真实实现需要调用 Apple 的 2FA 验证端点
        // CloudKit 本身在系统已登录时通常不需要单独 2FA
        // 此处为结构占位
        if code.isEmpty {
            return [
                "status": "waiting_2fa",
                "errorCode": "auth:2fa_invalid",
                "errorMessage": "Verification code is empty.",
            ]
        }
        return [
            "status": "authenticated",
            "accountId": "(system iCloud account)",
            "appleId": "(system iCloud account)",
            "displayName": "(system iCloud account)",
        ]
    }

    // MARK: - 存储查询

    /// 通过 CloudKit container usage API 查询存储空间。
    /// 对应设计文档 §12.3：getStorageInfo | CloudKit container usage API
    ///
    /// - Returns: 存储信息字典（对应 NativeStorageInfo，不含 free 字段）
    public static func getStorageInfo(accountId: String) -> [String: Any] {
        // CloudKit 不直接提供存储用量查询。
        // 真实实现通过 CKContainer 的 requestApplicationPermission + fetchUserRecordID
        // 或调用 iCloud 系统私有 API。
        // 此处为结构占位，返回 0 值。
        return [
            "total": 0,
            "used": 0,
            "photos": 0,
            "videos": 0,
            "other": 0,
        ]
    }

    // MARK: - Session 管理

    /// 查询当前 session 状态。
    public static func getSessionStatus() -> [String: Any] {
        let container = CKContainer.default()
        var valid = false
        let group = DispatchGroup()
        group.enter()
        container.accountStatus { status, _ in
            valid = (status == .available)
            group.leave()
        }
        group.wait()

        return [
            "valid": valid,
            "expiresSoon": false,
        ]
    }

    /// 刷新 CloudKit session。
    public static func refreshSession() -> [String: Any] {
        guard let systemAccount = getSystemiCloudAccount() else {
            return [
                "status": "not_authenticated",
                "errorCode": "auth:token_expired",
                "errorMessage": "No system iCloud account.",
            ]
        }
        return [
            "status": "authenticated",
            "accountId": systemAccount.appleId,
            "appleId": systemAccount.appleId,
            "displayName": systemAccount.displayName,
        ]
    }
}
