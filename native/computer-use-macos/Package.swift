// swift-tools-version: 6.0

import PackageDescription

let package = Package(
    name: "WhaleComputerUseMacOS",
    platforms: [
        // Keep equal to MACOS_DEPLOYMENT_TARGET, the helper's LSMinimumSystemVersion (#20418).
        .macOS("13.4")
    ],
    products: [
        .library(
            name: "WhaleComputerUseMacOSCore",
            targets: ["WhaleComputerUseMacOSCore"]
        ),
        .executable(
            name: "whale-computer-use-macos",
            targets: ["WhaleComputerUseMacOS"]
        )
    ],
    targets: [
        .target(
            name: "WhaleComputerUseMacOSCore",
            path: "Sources/WhaleComputerUseMacOSCore"
        ),
        .executableTarget(
            name: "WhaleComputerUseMacOS",
            dependencies: ["WhaleComputerUseMacOSCore"],
            path: "Sources/WhaleComputerUseMacOS"
        ),
        .testTarget(
            name: "WhaleComputerUseMacOSTests",
            dependencies: ["WhaleComputerUseMacOSCore"],
            path: "Tests/WhaleComputerUseMacOSTests"
        )
    ]
)
