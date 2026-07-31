// Photos Framework 桥接：封装 PHAsset / PHAssetCollection / PHImageManager / PHAssetChangeRequest。
//
// 对应设计文档 §12.1 macOS NativeProvider 时序：
// - getPhotos → PHAsset.fetchAssets()
// - getAlbums → PHAssetCollection.fetchAssetCollections()
// - getThumbnail → PHImageManager.requestImage()
// - downloadOriginal → PHImageManager.requestImageDataAndOrientation()
// - deletePhotos → PHAssetChangeRequest.deleteAssets()
//
// C ABI：通过 @_cdecl 暴露 C 函数供 Rust napi-rs 调用。
// PHAuthorizationState → 整数映射：0=granted, 1=denied, 2=not_determined, 3=restricted
// (.limited 映射为 0/granted，因为受限访问仍允许读取已选照片)

import Foundation
import Photos
import AppKit
import ImageIO

/// Photos Framework 操作桥接。
public enum PhotosFrameworkBridge {

    // MARK: - 权限

    /// 查询当前应用的 Photos 授权状态。
    /// 对应 NativeAddon.getPhotosPermissionStatus()。
    public static func getPermissionStatus() -> Int32 {
        let status = PHPhotoLibrary.authorizationStatus(for: .readWrite)
        switch status {
        case .authorized:
            return 0
        case .limited:
            // 受限访问仍允许读取已选照片，视为 granted
            return 0
        case .denied:
            return 1
        case .notDetermined:
            return 2
        case .restricted:
            return 3
        @unknown default:
            return 2
        }
    }

    /// 请求 Photos 库访问权限。
    public static func requestPermission(completion: @escaping (Int32) -> Void) {
        PHPhotoLibrary.requestAuthorization(for: .readWrite) { status in
            completion(Self.permissionStatusCode(status))
        }
    }

    private static func permissionStatusCode(_ status: PHAuthorizationStatus) -> Int32 {
        switch status {
        case .authorized, .limited: return 0
        case .denied: return 1
        case .notDetermined: return 2
        case .restricted: return 3
        @unknown default: return 2
        }
    }

    // MARK: - 照片列表

    /// 通过 PHAsset.fetchAssets() 获取照片列表。
    /// 对应设计文档：Business→Native→Addon→PHAsset.fetchAssets()→PhotoMetadata[]
    ///
    /// - Parameters:
    ///   - page: 页码（从 1 开始）
    ///   - pageSize: 每页数量
    ///   - albumId: 可选相册 ID，限定在该相册内查询
    ///   - fileType: 可选类型过滤（photo/video/all）
    /// - Returns: 照片元数据数组
    public static func fetchPhotos(
        page: Int,
        pageSize: Int,
        albumId: String? = nil,
        fileType: String? = nil
    ) -> [[String: Any]] {
        let options = PHFetchOptions()
        options.sortDescriptors = [NSSortDescriptor(key: "creationDate", ascending: false)]

        // 类型过滤
        if let fileType = fileType, fileType != "all" {
            let mediaType: PHAssetMediaType = (fileType == "video") ? .video : .image
            options.predicate = NSPredicate(format: "mediaType == %d", mediaType.rawValue)
        }

        let fetchResult: PHFetchResult<PHAsset>
        if let albumId = albumId,
           let collection = fetchAlbum(by: albumId) {
            fetchResult = PHAsset.fetchAssets(in: collection, options: options)
        } else {
            fetchResult = PHAsset.fetchAssets(with: options)
        }

        let offset = max(0, (page - 1) * pageSize)
        let upperBound = min(fetchResult.count, offset + pageSize)
        var results: [[String: Any]] = []
        guard offset < upperBound else { return results }
        for index in offset..<upperBound {
            results.append(Self.assetToDictionary(fetchResult.object(at: index)))
        }
        return results
    }

    // MARK: - 相册列表

    /// 通过 PHAssetCollection.fetchAssetCollections() 获取相册列表。
    /// 对应设计文档：PHAssetCollection.fetchAssetCollections()
    public static func fetchAlbums() -> [[String: Any]] {
        var results: [[String: Any]] = []

        // 用户相册
        let userAlbums = PHAssetCollection.fetchAssetCollections(
            with: .album,
            subtype: .albumRegular,
            options: nil
        )
        userAlbums.enumerateObjects { collection, _, _ in
            results.append(Self.collectionToDictionary(collection, source: "user"))
        }

        // 智能相册
        let smartAlbums = PHAssetCollection.fetchAssetCollections(
            with: .smartAlbum,
            subtype: .smartAlbumUserLibrary,
            options: nil
        )
        smartAlbums.enumerateObjects { collection, _, _ in
            results.append(Self.collectionToDictionary(collection, source: "smart"))
        }

        return results
    }

    // MARK: - 缩略图

    /// 通过 PHImageManager.requestImage() 获取缩略图数据。
    /// 对应设计文档：PHImageManager.requestImage()
    ///
    /// - Note: Photos Framework 的回调是异步的，此处使用同步等待以适配 C ABI。
    ///   生产环境应考虑使用 napi-rs 的 async 机制避免阻塞事件循环。
    public static func requestThumbnail(
        photoId: String,
        targetSize: CGSize = CGSize(width: 256, height: 256)
    ) -> Data? {
        guard let asset = fetchAsset(by: photoId) else { return nil }

        let options = PHImageRequestOptions()
        options.deliveryMode = .opportunistic
        options.resizeMode = .fast

        var resultData: Data?
        let semaphore = DispatchSemaphore(value: 0)

        PHImageManager.default().requestImageDataAndOrientation(
            for: asset,
            options: options
        ) { data, _, _, _ in
            guard let data = data else {
                semaphore.signal()
                return
            }
            resultData = Self.downsampledJPEG(data, targetSize: targetSize) ?? data
            semaphore.signal()
        }
        semaphore.wait()
        return resultData
    }

    // MARK: - 原图下载

    /// 通过 PHImageManager.requestImageDataAndOrientation() 获取原图数据。
    /// 对应设计文档：PHImageManager.requestImageDataAndOrientation()
    public static func requestOriginalData(photoId: String) -> Data? {
        guard let asset = fetchAsset(by: photoId) else { return nil }

        let options = PHImageRequestOptions()
        options.isNetworkAccessAllowed = true
        options.version = .current

        var resultData: Data?
        let semaphore = DispatchSemaphore(value: 0)

        PHImageManager.default().requestImageDataAndOrientation(
            for: asset,
            options: options
        ) { data, _, _, _ in
            resultData = data
            semaphore.signal()
        }
        semaphore.wait()
        return resultData
    }

    // MARK: - 删除

    /// 通过 PHAssetChangeRequest.deleteAssets() 删除照片。
    /// 对应设计文档：PHAssetChangeRequest.deleteAssets()
    ///
    /// - Returns: (deleted, failed) 计数
    public static func deletePhotos(photoIds: [String]) -> (deleted: Int, failed: Int) {
        var assets: [PHAsset] = []
        for id in photoIds {
            if let asset = fetchAsset(by: id) {
                assets.append(asset)
            }
        }

        var deleted = 0
        var failed = 0
        let semaphore = DispatchSemaphore(value: 0)
        var error: Error?

        PHPhotoLibrary.shared().performChanges {
            PHAssetChangeRequest.deleteAssets(assets as NSFastEnumeration)
        } completionHandler: { success, err in
            if success {
                deleted = assets.count
                failed = photoIds.count - assets.count
            } else {
                failed = photoIds.count
                error = err
            }
            semaphore.signal()
        }
        semaphore.wait()

        if error != nil {
            failed = photoIds.count
            deleted = 0
        }
        return (deleted, failed)
    }

    // MARK: - 辅助方法

    /// 通过 localIdentifier 获取单个 PHAsset。
    private static func fetchAsset(by id: String) -> PHAsset? {
        let result = PHAsset.fetchAssets(
            withLocalIdentifiers: [id],
            options: nil
        )
        return result.firstObject
    }

    /// 通过 localIdentifier 获取单个 PHAssetCollection。
    private static func fetchAlbum(by id: String) -> PHAssetCollection? {
        let result = PHAssetCollection.fetchAssetCollections(
            withLocalIdentifiers: [id],
            options: nil
        )
        return result.firstObject
    }

    /// 将 PHAsset 转换为字典（对应 NativePhotoRecord）。
    private static func assetToDictionary(_ asset: PHAsset) -> [String: Any] {
        let fileType: String
        switch asset.mediaType {
        case .video: fileType = "video"
        case .image: fileType = "photo"
        default: fileType = "photo"
        }

        // 文件大小和 MIME 类型通过 PHAssetResource 获取
        var fileSize: Int64 = 0
        var mimeType = "image/jpeg"
        var filename = "unknown"
        let resources = PHAssetResource.assetResources(for: asset)
        if let resource = resources.first {
            fileSize = resource.value(forKey: "fileSize") as? Int64 ?? 0
            filename = resource.originalFilename
            // PHAssetResource.uniformTypeIdentifier 可推断 MIME 类型
            let uti = resource.uniformTypeIdentifier
            mimeType = mimeFromUTI(uti)
        }

        return [
            "id": asset.localIdentifier,
            "remoteId": asset.localIdentifier,
            "filename": filename,
            "fileType": fileType,
            "mimeType": mimeType,
            "fileSize": fileSize,
            "width": asset.pixelWidth,
            "height": asset.pixelHeight,
            "takenAt": ISO8601DateFormatter().string(from: asset.creationDate ?? Date()),
        ]
    }

    /// 将 PHAssetCollection 转换为字典（对应 NativeAlbumRecord）。
    private static func collectionToDictionary(
        _ collection: PHAssetCollection,
        source: String
    ) -> [String: Any] {
        return [
            "id": collection.localIdentifier,
            "remoteId": collection.localIdentifier,
            "name": collection.localizedTitle ?? "",
            "photoCount": collection.estimatedAssetCount,
            "source": source,
        ]
    }

    /// UTI → MIME 类型映射（简化版）。
    private static func mimeFromUTI(_ uti: String) -> String {
        switch uti {
        case "public.jpeg": return "image/jpeg"
        case "public.png": return "image/png"
        case "com.apple.quicktime-movie": return "video/quicktime"
        case "public.mpeg-4": return "video/mp4"
        case "public.heic": return "image/heic"
        default: return "application/octet-stream"
        }
    }

    private static func downsampledJPEG(_ data: Data, targetSize: CGSize) -> Data? {
        guard let source = CGImageSourceCreateWithData(data as CFData, nil) else {
            return nil
        }
        let options: [CFString: Any] = [
            kCGImageSourceCreateThumbnailFromImageAlways: true,
            kCGImageSourceCreateThumbnailWithTransform: true,
            kCGImageSourceThumbnailMaxPixelSize: max(targetSize.width, targetSize.height),
        ]
        guard let image = CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary) else {
            return nil
        }
        return NSBitmapImageRep(cgImage: image).representation(using: .jpeg, properties: [:])
    }
}

// MARK: - C ABI 暴露（供 Rust napi-rs 调用）

/// 查询 Photos 授权状态。返回整数：0=granted, 1=denied, 2=not_determined, 3=restricted
@_cdecl("icloud_sync_get_permission_status")
public func icloud_sync_get_permission_status() -> Int32 {
    return PhotosFrameworkBridge.getPermissionStatus()
}
