"""在独立的 HP 50g ROM 进程中逐题回放固定按键，核对 LCD、RPL 和纸带。"""
import argparse
import base64
from concurrent.futures import ThreadPoolExecutor
import copy
from dataclasses import dataclass
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import tempfile
import zlib

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[2]
ROM_SHA256 = "b01c13e24a692f35e6087106d58ec205b4696d5b5e35d57f8f94015f8bb1f1ca"
RPN_DEC = "mode soft2 down soft6 soft6 alpha alpha soft4 soft5 soft3 enter".split()


def entries(path):
    rows = {}
    for line in path.read_text(encoding="utf-8").splitlines():
        row = json.loads(line)
        if row["id"] in rows:
            raise ValueError(f"{path.name} 中题号重复 {row['id']}")
        rows[row["id"]] = row
    return rows


def reference(path):
    rows = entries(path)
    for row in rows.values():
        for frame in row["frames"]:
            frame["lcd"] = zlib.decompress(base64.b64decode(frame.pop("lcdZ"), validate=True))
            if len(frame["lcd"]) != 1310:
                raise ValueError(f"{row['id']} 基准 LCD 长度错误")
    return rows


def screen(lcd):
    """把逐行高位在先的 LCD 位图按每字符两行像素呈现。"""
    bits = f"{int.from_bytes(lcd, 'big'):010480b}"
    return "\n".join(
        "".join(" ▀▄█"[int(bits[k]) + 2 * int(bits[k + 131])]
                for k in range(i, i + 131)).rstrip()
        for i in range(0, len(bits), 262)
    )


class Unstable(ValueError):
    """设备未空闲、双读不一致或无法完整读栈。"""


def unpack(line):
    idle, pixels, paper, *rpl = line.split()
    if len(pixels) != 131 * 80 or not paper.startswith("_"):
        raise ValueError("探针返回了无效帧")
    frame = dict(lcd=int(pixels, 2).to_bytes(1310, "big"), rpl=rpl, paper=paper[1:])
    return idle == "1" and "?" not in rpl, frame


@dataclass(repr=False)
class Probe:
    binary: Path
    rom: bytes
    keys: dict

    def run(self, setup_keys, segments):
        """每次调用冷启动一次，返回起点和每段末尾的稳定帧。空段也会双读。"""
        f6 = "=" + self.keys["soft6"]
        args = [self.binary, f6, "~3500", f6, "~3500"]
        steps = [RPN_DEC + setup_keys, *segments]
        for step in steps:
            held = set()
            for token in step:
                action = {">": "+", "<": "-"}.get(token[:1], "=")
                name = token if action == "=" else token[1:]
                if name not in self.keys:
                    raise ValueError(f"未知按键 {token}")
                if (action == "-") != (name in held):
                    raise ValueError(f"按键未正确配对 {token}")
                if action == "+":
                    held.add(name)
                elif action == "-":
                    held.remove(name)
                args.append(action + self.keys[name])
            if held:
                raise ValueError(f"段末有未释放按键 {sorted(held)}")
            args.append("?")

        result = subprocess.run(args, input=self.rom, capture_output=True, timeout=45)
        if result.returncode:
            raise RuntimeError(f"探针退出 {result.returncode} {result.stderr.decode().strip()}")
        lines = result.stdout.decode("ascii").splitlines()
        if len(lines) != 2 * len(steps):
            raise ValueError("探针返回帧数错误")
        frames = []
        for i, (first, second) in enumerate(zip(lines[::2], lines[1::2])):
            idle1, a = unpack(first)
            idle2, b = unpack(second)
            if not (idle1 and idle2 and a == b):
                raise Unstable(f"检查点 {i} 未空闲、双读不一致或读栈失败\n{screen(b['lcd'])}")
            frames.append(b)
        return frames

    def capture(self, row):
        return self.run(row["setupKeys"], [s for turn in row["turns"] for s in turn["segments"]])


def build(temp):
    """链接已构建的 SwiftPM 调试对象，探针及 ROM 只供本次评测使用。"""
    path = Path(os.environ.get("HP50G_ROM", ROOT / "emu48/hp4950emurom/rom.49g")).expanduser()
    if not path.is_file():
        raise FileNotFoundError(f"未找到 {path}，请用 HP50G_ROM 指向本机合法的 HP 50g 2.15 ROM")
    rom = path.read_bytes()
    if hashlib.sha256(rom).hexdigest() != ROM_SHA256:
        raise ValueError("HP50G_ROM 与评测基线不一致，需要 Q 机型 2.15 的 packed ROM")
    if not shutil.which("clang"):
        raise FileNotFoundError("找不到 clang，请安装 Xcode 命令行工具")
    binary = Path(temp).resolve() / "mac50g-eval"
    args = ["clang", "-O2", "-Wall", "-Wextra", HERE / "probe.c"]
    for core in ("Emu48LegacyCore", "HP82240Core"):
        obj = ROOT / ".build/debug" / (core + ".o")
        objects = [obj] if obj.is_file() else sorted((obj.parent / (core + ".build")).rglob("*.o"))
        if not objects:
            raise FileNotFoundError(f"缺少 {core} 调试产物，请先在仓库根目录执行 swift build")
        args.extend(["-I", ROOT / "Sources" / core / "include", *objects])
    subprocess.run([*args, "-lc++", "-o", binary], check=True)

    # 使用与宿主相同的矩阵，键位表改变时拒绝不完整的映射。
    source = (ROOT / "Sources/Mac50gHost/HP50gKey.swift").read_text(encoding="utf-8")
    binding = r"case\s+\.(\w+):\s*return\s*\((\d+),\s*0x([0-9a-fA-F]+)\)"
    keys = {name: f"{row}:{mask}" for name, row, mask in re.findall(binding, source)}
    keys["on"] = "-1:0"
    if len(keys) != 51 or len(set(keys.values())) != 51:
        raise ValueError("未能从 HP50gKey.swift 提取完整的 51 键映射")
    return Probe(binary, rom, keys)


def variants(row):
    # v1.1 只有建场使用长按。逐键删除范围仅含各用户轮的普通按键。
    for i, turn in enumerate(row["turns"]):
        for j, segment in enumerate(turn["segments"]):
            for k, key in enumerate(segment):
                other = copy.deepcopy(row)
                del other["turns"][i]["segments"][j][k]
                yield other, [i + 1, j + 1, k + 1, key]


def trim(probe, row, baseline, pool):
    ends = []
    index = 0
    for turn in row["turns"]:
        index += len(turn["segments"])
        ends.append(index)

    def deleted(item):
        other, pos = item
        try:
            frames = probe.capture(other)
        except Unstable:
            return "unstable", pos
        same = all(frames[i] == baseline[i] for i in ends)
        return "same" if same else "different", pos

    result = dict(id=row["id"], tested=0, same=[], unstable=[])
    for kind, pos in pool.map(deleted, variants(row)):
        result["tested"] += 1
        if kind != "different":
            result[kind].append(pos)
    return result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("ids", nargs="*", help="主集题号，可指定多个，留空回放 100 题")
    parser.add_argument("--quick", action="store_true", help="每类第 01、02 题，共 20 题")
    parser.add_argument("--jobs", type=int, default=3, choices=range(1, 9), help="同时运行的进程数")
    parser.add_argument("--trim", action="store_true", help="另做逐键删除实验并核对结果，耗时较长")
    parser.add_argument("--show", action="store_true", help="直接显示双读后的 LCD 和原始对象")
    args = parser.parse_args()
    if args.quick and args.ids:
        parser.error("--quick 和指定题号不能同时使用")
    cases = entries(HERE.parent / "cases.jsonl")
    paths = entries(HERE.parent / "paths.jsonl")
    refs = reference(HERE / "frames.jsonl")
    if len(cases) != 100 or cases.keys() != refs.keys() or not cases.keys() <= paths.keys():
        raise ValueError("主集、按键路径或参考帧题号不完整")
    ids = args.ids or [k for k in cases if not args.quick or k.endswith(("-01", "-02"))]
    if not set(ids) <= cases.keys() or len(ids) != len(set(ids)):
        parser.error("仅接受不重复的主集 ROM 题号")

    with tempfile.TemporaryDirectory() as tmp, ThreadPoolExecutor(args.jobs) as pool:
        probe = build(tmp)
        failures = []
        count = 0

        def capture(cid):
            try:
                return probe.capture(paths[cid])
            except (ValueError, RuntimeError, subprocess.TimeoutExpired) as exc:
                return str(exc)

        for cid, frames in zip(ids, pool.map(capture, ids)):
            baseline = refs[cid]["frames"]
            if isinstance(frames, str):
                failures.append(f"{cid} {frames}")
                continue
            if len(frames) != len(baseline):
                failures.append(f"{cid} 记录点数量变化")
                continue
            count += len(frames)
            for i, (actual, expected) in enumerate(zip(frames, baseline)):
                location = "起点" if i == 0 else f"第 {i} 段"
                changes = [k for k in actual if actual[k] != expected[k]]
                if changes:
                    failures.append(f"{cid} {location} 差异 {', '.join(changes)}")
                if changes or args.show:
                    print(cid, location, "RPL", actual["rpl"], "纸带", actual["paper"])
                    print(screen(actual["lcd"]), flush=True)
        if failures:
            raise ValueError("\n".join(failures))
        print(f"{len(ids)} 题共 {count} 个检查点的 LCD、RPL 和纸带与参考一致。", flush=True)
        if args.trim:
            deletions = entries(HERE / "deletions.jsonl")
            for cid in ids:
                result = trim(probe, paths[cid], refs[cid]["frames"], pool)
                print(json.dumps(result), flush=True)
                if result != deletions[cid]:
                    raise ValueError(f"{cid} 逐键删除实验与参考不符")


if __name__ == "__main__":
    try:
        main()
    except (OSError, ValueError, KeyError, RuntimeError, subprocess.SubprocessError, zlib.error) as exc:
        sys.exit(f"ROM 回放失败，{exc}")
