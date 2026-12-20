#!/usr/bin/env bash
set -euo pipefail

# 分架构检查最终链接结果，防止把部署目标当成 SDK 版本而启用旧版 AppKit 外观。
binary="$1"
minimum="$2"
sdk="$(xcrun --sdk macosx --show-sdk-version)"
metadata="$(xcrun vtool -show-build "$binary")"
actual_minimum="$(awk '$1 == "minos" {print $2}' <<< "$metadata")"
actual_sdk="$(awk '$1 == "sdk" {print $2}' <<< "$metadata")"

if [[ "$actual_minimum" != "$minimum" || "$actual_sdk" != "$sdk" ]]; then
    echo "错误：$binary 应使用 macOS $sdk SDK，最低支持 macOS ${minimum}。" >&2
    echo "$metadata" >&2
    exit 1
fi
