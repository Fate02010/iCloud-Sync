// napi-rs entry point: exposes macOS native operations to Node.js.
//
// 架构：Node.js → napi-rs (Rust) → C ABI → Swift (Photos Framework / CloudKit)
//
// 本文件定义 #[napi] 标注的方法，对应 TypeScript 侧 NativeAddon 接口。
// Swift 侧通过 extern "C" 函数暴露操作，Rust 在此桥接。
//
// 当前状态：结构已搭建，Swift FFI 函数声明已列出，方法体为占位实现。
// 编译需要在 macOS 上安装 Xcode + Swift 工具链，并由 build.rs 编译 Swift Package。

#![deny(clippy::all)]

#[macro_use]
extern crate napi_derive;

use napi::bindgen_prelude::*;

/// Swift FFI 函数声明。Swift 侧以 extern "C" 实现，返回 C 兼容的结构。
/// 实际签名和返回类型由 Swift 侧 PhotosFramework.swift / CloudKitBridge.swift 定义。
extern "C" {
    fn icloud_sync_get_permission_status() -> i32;
    fn icloud_sync_authenticate(
        apple_id: *const u8,
        apple_id_len: usize,
        password: *const u8,
        password_len: usize,
    ) -> *mut AuthResultFFI;
    fn icloud_sync_get_photos(
        account_id: *const u8,
        account_id_len: usize,
        page: u32,
        page_size: u32,
    ) -> *mut PhotoArrayFFI;
    fn icloud_sync_get_albums(
        account_id: *const u8,
        account_id_len: usize,
    ) -> *mut AlbumArrayFFI;
    fn icloud_sync_get_thumbnail(
        photo_id: *const u8,
        photo_id_len: usize,
    ) -> *mut BufferFFI;
    fn icloud_sync_download_original(
        photo_id: *const u8,
        photo_id_len: usize,
    ) -> *mut BufferFFI;
    fn icloud_sync_delete_photos(
        photo_ids: *const *const u8,
        photo_ids_len: *const usize,
        count: usize,
    ) -> *mut DeleteResultFFI;
    fn icloud_sync_get_storage_info(
        account_id: *const u8,
        account_id_len: usize,
    ) -> *mut StorageInfoFFI;
    fn icloud_sync_get_session_status() -> *mut SessionStatusFFI;
    fn icloud_sync_refresh_session() -> *mut AuthResultFFI;
    fn icloud_sync_verify_2fa(
        code: *const u8,
        code_len: usize,
    ) -> *mut AuthResultFFI;
    fn icloud_sync_free_string(ptr: *mut u8);
    fn icloud_sync_free_array(ptr: *mut u8, count: usize);
}

/// C ABI 兼容的结构体占位，实际布局由 Swift 侧定义。
#[repr(C)]
struct AuthResultFFI {
    status: i32,
    account_id: *mut u8,
    account_id_len: usize,
    apple_id: *mut u8,
    apple_id_len: usize,
    display_name: *mut u8,
    display_name_len: usize,
    error_code: *mut u8,
    error_code_len: usize,
    error_message: *mut u8,
    error_message_len: usize,
    unlock_at: i64,
}

#[repr(C)]
struct PhotoArrayFFI {
    count: usize,
    data: *mut u8,
}

#[repr(C)]
struct AlbumArrayFFI {
    count: usize,
    data: *mut u8,
}

#[repr(C)]
struct BufferFFI {
    data: *mut u8,
    len: usize,
}

#[repr(C)]
struct DeleteResultFFI {
    deleted: u32,
    failed: u32,
}

#[repr(C)]
struct StorageInfoFFI {
    total: u64,
    used: u64,
    photos: u64,
    videos: u64,
    other: u64,
}

#[repr(C)]
struct SessionStatusFFI {
    valid: i32,
    expires_soon: i32,
}

/// napi-rs 暴露给 Node.js 的原生 addon。
/// 对应 TypeScript 侧 NativeAddon 接口（electron/platform/native-provider.ts）。
#[napi]
pub struct ICloudSyncNative {}

#[napi]
impl ICloudSyncNative {
    #[napi(constructor)]
    pub fn new() -> Result<Self> {
        Ok(Self {})
    }

    /// 查询 Photos Framework 授权状态。对应 PHAuthorizationState。
    #[napi]
    pub fn get_photos_permission_status(&self) -> Result<String> {
        let status = unsafe { icloud_sync_get_permission_status() };
        Ok(match status {
            0 => "granted",
            1 => "denied",
            2 => "not_determined",
            3 => "restricted",
            _ => "not_determined",
        }
        .to_string())
    }

    /// 通过系统 iCloud 账户 + CloudKit 认证。
    #[napi]
    pub fn authenticate(&self, _apple_id: String, _password: String) -> Result<()> {
        // TODO: 调用 Swift FFI，解析 AuthResultFFI 并转换为 napi 对象
        Err(Error::from_reason("authenticate: not implemented (native addon not compiled)"))
    }

    /// CloudKit 2FA 验证。
    #[napi]
    pub fn verify_2fa(&self, _code: String) -> Result<()> {
        Err(Error::from_reason("verify_2fa: not implemented (native addon not compiled)"))
    }

    /// 通过 PHAsset.fetchAssets() 获取照片列表。
    #[napi]
    pub fn get_photos(&self, _account_id: String, _page: u32, _page_size: u32) -> Result<()> {
        Err(Error::from_reason("get_photos: not implemented (native addon not compiled)"))
    }

    /// 通过 PHAssetCollection.fetchAssetCollections() 获取相册列表。
    #[napi]
    pub fn get_albums(&self, _account_id: String) -> Result<()> {
        Err(Error::from_reason("get_albums: not implemented (native addon not compiled)"))
    }

    /// 通过 PHImageManager.requestImage() 获取缩略图。
    #[napi]
    pub fn get_thumbnail(&self, _photo_id: String) -> Result<Buffer> {
        Err(Error::from_reason("get_thumbnail: not implemented (native addon not compiled)"))
    }

    /// 通过 PHImageManager.requestImageDataAndOrientation() 获取原图数据。
    #[napi]
    pub fn download_original(&self, _photo_id: String) -> Result<Buffer> {
        Err(Error::from_reason("download_original: not implemented (native addon not compiled)"))
    }

    /// 通过 PHAssetChangeRequest.deleteAssets() 删除照片。
    #[napi]
    pub fn delete_photos(&self, _photo_ids: Vec<String>) -> Result<()> {
        Err(Error::from_reason("delete_photos: not implemented (native addon not compiled)"))
    }

    /// 通过 CloudKit container usage API 查询存储空间。
    #[napi]
    pub fn get_storage_info(&self, _account_id: String) -> Result<()> {
        Err(Error::from_reason("get_storage_info: not implemented (native addon not compiled)"))
    }

    /// 查询当前 session 状态。
    #[napi]
    pub fn get_session_status(&self) -> Result<()> {
        Err(Error::from_reason("get_session_status: not implemented (native addon not compiled)"))
    }

    /// 刷新 CloudKit session。
    #[napi]
    pub fn refresh_session(&self) -> Result<()> {
        Err(Error::from_reason("refresh_session: not implemented (native addon not compiled)"))
    }
}
