#!/usr/bin/env python3
"""校验 Finder 文档声明，阻止本地计算器数据进入应用包或对应源码归档。"""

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
        raise SystemExit(f"错误：{plist} 缺少 .mac50g 文件类型声明")
    if not any(
        item.get("LSItemContentTypes") == [DOCUMENT_TYPE]
        and item.get("CFBundleTypeRole") == "Editor"
        and item.get("LSHandlerRank") == "Owner"
        for item in info.get("CFBundleDocumentTypes", [])
    ):
        raise SystemExit(f"错误：{plist} 缺少 .mac50g 文档编辑器关联")


def verify_file(name, size, header):
    # 同时检查文件名和文件头，避免重命名的文档、旧版自动存档或内核快照外泄。
    filename = Path(name).name.lower()
    if (filename.endswith(LOCAL_EXTENSIONS) or filename.startswith(("gxrom-", "sxrom-"))
            or header.startswith((b"Mac50gDC", b"Mac50g01", b"HP48STG1", b"KINPOUPDATEIMAGE"))):
        raise SystemExit(f"错误：制品含计算器本地文件 {name}")
    # 48SX/GX、49G 和 50g 的 packed / unpacked 镜像可能没有扩展名。
    if size in (262144, 524288, 1048576, 2097152, 4194304):
        if (filename.endswith(".bin") or header.startswith((b"\x32\x96\x1b\x80", b"\x02\x03\x06\x09"))
                or header[2:6] == b"\x80\x10\x08\x03" or header[4:10] == b"\x00\x08\x00\x01\x08\x00"):
            raise SystemExit(f"错误：制品含疑似 ROM 镜像 {name}")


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
