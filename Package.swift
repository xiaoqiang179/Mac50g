// swift-tools-version: 6.0

import PackageDescription

// Swift Build can drop SDKROOT while linking, causing the linker to use the deployment target as the SDK version.
// Pass SwiftPM’s selected SDK to Clang while keeping the macOS 13 deployment target independent.
let appLinkerSettings: [LinkerSetting] = {
    guard let sdk = Context.environment["SDKROOT"], sdk.hasPrefix("/") else { return [] }
    return [.unsafeFlags(["-Xclang-linker", "-isysroot", "-Xclang-linker", sdk])]
}()

// Only an explicit local development build can resolve the private checkout.
let saturnPath = Context.environment["MAC50G_SATURNCORE_PATH"] ?? ""
let pilotSettings: [SwiftSetting] = saturnPath.isEmpty ? [] : [.define("MAC50G_SATURNCORE")]
let pilotDependency: [Target.Dependency] = saturnPath.isEmpty ? [] : [
    .product(name: "CalculatorCore", package: "SaturnCore")
]

let package = Package(
    name: "Mac50g",
    defaultLocalization: "en",
    platforms: [
        .macOS(.v13)
    ],
    products: [
        .executable(name: "Mac50g", targets: ["Mac50g"]),
        .executable(name: "HP50gFontExtractor", targets: ["HP50gFontExtractor"])
    ],
    dependencies: saturnPath.isEmpty ? [] : [.package(name: "SaturnCore", path: saturnPath)],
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
            name: "HP82240Core",
            publicHeadersPath: "include"
        ),
        .target(
            name: "Mac50gHost",
            dependencies: ["Emu48LegacyCore", "HP82240Core"] + pilotDependency,
            path: "Sources/Mac50gHost",
            swiftSettings: pilotSettings
        ),
        .target(
            name: "Mac50gL10n",
            resources: [.process("Resources")]
        ),
        .target(
            name: "Mac50gAIAssistant",
            dependencies: ["Mac50gL10n"],
            path: "tools/ai-assistant/native"
        ),
        .executableTarget(
            name: "Mac50g",
            dependencies: ["Emu48LegacyCore", "Mac50gHost", "Mac50gAIAssistant", "Mac50gL10n"],
            path: "Sources/Mac50g",
            resources: [.embedInCode("Indicators"), .embedInCode("KeyLegends.svg")],
            swiftSettings: pilotSettings,
            linkerSettings: appLinkerSettings
        ),
        .executableTarget(
            name: "HP50gFontExtractor",
            dependencies: ["Emu48LegacyCore"],
            path: "Sources/HP50gFontExtractor"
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
            name: "CoreDifferentialTests",
            dependencies: ["HPEmuCore", "Emu48LegacyCore"]
        ),
        .testTarget(
            name: "HP82240CoreTests",
            dependencies: ["HP82240Core"]
        ),
        .testTarget(
            name: "Mac50gHostTests",
            dependencies: ["Mac50gHost", "Emu48LegacyCore"],
            path: "Tests/Mac50gHostTests"
        ),
        .testTarget(
            name: "Mac50gL10nTests",
            dependencies: ["Mac50gL10n"]
        ),
        .testTarget(
            name: "Mac50gAppTests",
            dependencies: ["Mac50g", "Mac50gHost", "Mac50gL10n", "Mac50gAIAssistant"],
            swiftSettings: pilotSettings
        ),
        .testTarget(
            name: "Mac50gAIAssistantTests",
            dependencies: ["Mac50gAIAssistant", "Mac50gL10n"],
            path: "tools/ai-assistant/native-tests"
        )
    ]
)

if !saturnPath.isEmpty {
    package.targets.append(.testTarget(name: "SaturnPilotTests", dependencies: ["Mac50gHost"]))
}
