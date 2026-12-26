#!/usr/bin/env python3
"""Check Finder associations and keep local calculator data out of app bundles and source archives."""

import plistlib
import sys
import tarfile
from pathlib import Path


DOCUMENT_TYPE = "com.sunyongqiang.mac50g.document"
LOCAL_EXTENSIONS = (".mac50g", ".mac50gstate", ".mac50gbackup", ".rom", ".49g", ".50g",
                    ".e48", ".e49", ".w48", ".sdimg")


def verify_document_type(plist):
    with plist.open("rb") as stream:
        info = plistlib.load(stream)
    if not any(
        item.get("UTTypeIdentifier") == DOCUMENT_TYPE
        and "public.data" in item.get("UTTypeConformsTo", [])
        and item.get("UTTypeTagSpecification", {}).get("public.filename-extension") == ["mac50g"]
        for item in info.get("UTExportedTypeDeclarations", [])
    ):
        raise SystemExit(f"Error: missing .mac50g file type declaration in {plist}")
    if not any(
        item.get("LSItemContentTypes") == [DOCUMENT_TYPE]
        and item.get("CFBundleTypeRole") == "Editor"
        and item.get("LSHandlerRank") == "Owner"
        for item in info.get("CFBundleDocumentTypes", [])
    ):
        raise SystemExit(f"Error: missing .mac50g document editor association in {plist}")


def verify_file(name, size, header):
    # Check both names and headers to catch renamed documents, legacy autosaves and core snapshots.
    filename = Path(name).name.lower()
    if (filename.endswith(LOCAL_EXTENSIONS) or filename.startswith(("gxrom-", "sxrom-"))
            or header.startswith((b"Mac50gDC", b"Mac50g01", b"HP48STG1", b"KINPOUPDATEIMAGE"))):
        raise SystemExit(f"Error: package contains local calculator data in {name}")
    # Packed and unpacked 48SX/GX, 49G and 50g images can lack a file extension.
    if size in (262144, 524288, 1048576, 2097152, 4194304):
        if (filename.endswith(".bin") or header.startswith((b"\x32\x96\x1b\x80", b"\x02\x03\x06\x09"))
                or header[2:6] == b"\x80\x10\x08\x03" or header[4:10] == b"\x00\x08\x00\x01\x08\x00"):
            raise SystemExit(f"Error: possible ROM image in package: {name}")


def verify_package(path):
    if path.is_dir():
        verify_document_type(path / "Contents/Info.plist")
        for file in path.rglob("*"):
            if not file.is_symlink() and file.is_file():
                with file.open("rb") as stream:
                    verify_file(file.relative_to(path), file.stat().st_size, stream.read(16))
    else:
        with tarfile.open(path, "r:*") as archive:
            for member in archive:
                if member.isfile():
                    with archive.extractfile(member) as stream:
                        verify_file(member.name, member.size, stream.read(16))


if __name__ == "__main__":
    verify_package(Path(sys.argv[1]))
