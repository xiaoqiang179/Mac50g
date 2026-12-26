#!/usr/bin/env bash
set -euo pipefail

# Check the linked SDK on each architecture. Confusing it with the deployment target can enable legacy AppKit styling.
binary="$1"
minimum="$2"
sdk="$(xcrun --sdk macosx --show-sdk-version)"
metadata="$(xcrun vtool -show-build "$binary")"
actual_minimum="$(awk '$1 == "minos" {print $2}' <<< "$metadata")"
actual_sdk="$(awk '$1 == "sdk" {print $2}' <<< "$metadata")"

if [[ "$actual_minimum" != "$minimum" || "$actual_sdk" != "$sdk" ]]; then
    echo "Error: $binary must link against the macOS $sdk SDK with a minimum deployment target of macOS ${minimum}." >&2
    echo "$metadata" >&2
    exit 1
fi
