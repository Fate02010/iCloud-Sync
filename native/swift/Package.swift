// swift-tools-version:5.9
// Swift Package Manager 配置：构建 macOS 原生桥接库。
//
// 编译产物为静态库，由 Rust napi-rs build.rs 链接。
// 依赖系统框架：Photos、CloudKit、Foundation。

import PackageDescription

let package = Package(
    name: "ICloudSyncNative",
    platforms: [
        .macOS(.v13)
    ],
    products: [
        .library(
            name: "ICloudSyncNative",
            type: .static,
            targets: ["PhotosFramework", "CloudKitBridge"]
        ),
    ],
    targets: [
        .target(
            name: "PhotosFramework",
            dependencies: [],
            path: "Sources",
            exclude: ["CloudKitBridge.swift"],
            sources: ["PhotosFramework.swift"]
        ),
        .target(
            name: "CloudKitBridge",
            dependencies: ["PhotosFramework"],
            path: "Sources",
            exclude: ["PhotosFramework.swift"],
            sources: ["CloudKitBridge.swift"]
        ),
    ]
)
