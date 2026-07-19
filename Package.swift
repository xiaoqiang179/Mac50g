// swift-tools-version: 6.0

import PackageDescription

let package = Package(
    name: "HP48Emu",
    platforms: [
        .macOS(.v13)
    ],
    products: [
        .executable(name: "HP48Emu", targets: ["HP48Emu"])
    ],
    targets: [
        .target(
            name: "Emu48LegacyCore",
            path: "Sources/Emu48LegacyCore",
            publicHeadersPath: "include",
            cSettings: [
                .define("_USRDLL"),
                .unsafeFlags(["-fno-strict-aliasing"])
            ]
        ),
        .target(
            name: "HPEmuCore",
            publicHeadersPath: "include"
        ),
        .target(
            name: "HP48EmuHost"
        ),
        .executableTarget(
            name: "HP48Emu",
            dependencies: ["Emu48LegacyCore", "HP48EmuHost"]
        ),
        .testTarget(
            name: "HPEmuCoreTests",
            dependencies: ["HPEmuCore"]
        ),
        .testTarget(
            name: "Emu48LegacyCoreTests",
            dependencies: ["Emu48LegacyCore"]
        ),
        .testTarget(
            name: "HP48EmuHostTests",
            dependencies: ["HP48EmuHost"]
        )
    ]
)
