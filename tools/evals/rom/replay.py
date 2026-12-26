"""Replay fixed keys in an isolated HP 50g ROM process per case and check the LCD, RPL objects and paper."""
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
            raise ValueError(f"{path.name} contains a duplicate case ID {row['id']}")
        rows[row["id"]] = row
    return rows


def reference(path):
    rows = entries(path)
    for row in rows.values():
        for frame in row["frames"]:
            frame["lcd"] = zlib.decompress(base64.b64decode(frame.pop("lcdZ"), validate=True))
            if len(frame["lcd"]) != 1310:
                raise ValueError(f"{row['id']} has an invalid reference LCD length")
    return rows


def screen(lcd):
    """Render the row-major, MSB-first LCD bitmap with two pixel rows per character."""
    bits = f"{int.from_bytes(lcd, 'big'):010480b}"
    return "\n".join(
        "".join(" ▀▄█"[int(bits[k]) + 2 * int(bits[k + 131])]
                for k in range(i, i + 131)).rstrip()
        for i in range(0, len(bits), 262)
    )


class Unstable(ValueError):
    """The device was busy, the two reads differed or the stack read was incomplete."""


def unpack(line):
    idle, pixels, paper, *rpl = line.split()
    if len(pixels) != 131 * 80 or not paper.startswith("_"):
        raise ValueError("The probe returned an invalid frame")
    frame = dict(lcd=int(pixels, 2).to_bytes(1310, "big"), rpl=rpl, paper=paper[1:])
    return idle == "1" and "?" not in rpl, frame


@dataclass(repr=False)
class Probe:
    binary: Path
    rom: bytes
    keys: dict

    def run(self, setup_keys, segments):
        """Cold-start and capture stable frames at setup and each segment end. Read even empty segments twice."""
        f6 = "=" + self.keys["soft6"]
        args = [self.binary, f6, "~3500", f6, "~3500"]
        steps = [RPN_DEC + setup_keys, *segments]
        for step in steps:
            held = set()
            for token in step:
                action = {">": "+", "<": "-"}.get(token[:1], "=")
                name = token if action == "=" else token[1:]
                if name not in self.keys:
                    raise ValueError(f"Unknown key {token}")
                if (action == "-") != (name in held):
                    raise ValueError(f"Unmatched key event {token}")
                if action == "+":
                    held.add(name)
                elif action == "-":
                    held.remove(name)
                args.append(action + self.keys[name])
            if held:
                raise ValueError(f"Keys still held at segment end {sorted(held)}")
            args.append("?")

        result = subprocess.run(args, input=self.rom, capture_output=True, timeout=45)
        if result.returncode:
            raise RuntimeError(f"Probe exited with status {result.returncode} {result.stderr.decode().strip()}")
        lines = result.stdout.decode("ascii").splitlines()
        if len(lines) != 2 * len(steps):
            raise ValueError("The probe returned an unexpected frame count")
        frames = []
        for i, (first, second) in enumerate(zip(lines[::2], lines[1::2])):
            idle1, a = unpack(first)
            idle2, b = unpack(second)
            if not (idle1 and idle2 and a == b):
                raise Unstable(f"Checkpoint {i} failed due to a busy device, inconsistent reads or an incomplete stack\n{screen(b['lcd'])}")
            frames.append(b)
        return frames

    def capture(self, row):
        return self.run(row["setupKeys"], [s for turn in row["turns"] for s in turn["segments"]])


def build(temp):
    """Link existing SwiftPM debug objects and use the probe and ROM only for this run."""
    path = Path(os.environ.get("HP50G_ROM", ROOT / "emu48/hp4950emurom/rom.49g")).expanduser()
    if not path.is_file():
        raise FileNotFoundError(f"Could not find {path}. Set HP50G_ROM to a legally obtained local HP 50g 2.15 ROM")
    rom = path.read_bytes()
    if hashlib.sha256(rom).hexdigest() != ROM_SHA256:
        raise ValueError("HP50G_ROM does not match the baseline. Use the packed 2.15 ROM for model Q")
    if not shutil.which("clang"):
        raise FileNotFoundError("Could not find clang. Install the Xcode Command Line Tools")
    binary = Path(temp).resolve() / "mac50g-eval"
    args = ["clang", "-O2", "-Wall", "-Wextra", HERE / "probe.c"]
    for core in ("Emu48LegacyCore", "HP82240Core"):
        obj = ROOT / ".build/debug" / (core + ".o")
        objects = [obj] if obj.is_file() else sorted((obj.parent / (core + ".build")).rglob("*.o"))
        if not objects:
            raise FileNotFoundError(f"Missing {core} debug objects. From the repository root, run swift build")
        args.extend(["-I", ROOT / "Sources" / core / "include", *objects])
    subprocess.run([*args, "-lc++", "-o", binary], check=True)

    # Reuse the host matrix and reject partial mappings if the key table changes.
    source = (ROOT / "Sources/Mac50gHost/HP50gKey.swift").read_text(encoding="utf-8")
    binding = r"case\s+\.(\w+):\s*return\s*\((\d+),\s*0x([0-9a-fA-F]+)\)"
    keys = {name: f"{row}:{mask}" for name, row, mask in re.findall(binding, source)}
    keys["on"] = "-1:0"
    if len(keys) != 51 or len(set(keys.values())) != 51:
        raise ValueError("Could not extract all 51 key mappings from HP50gKey.swift")
    return Probe(binary, rom, keys)


def variants(row):
    # v1.1 uses long presses only during setup. Delete only ordinary keys from user turns.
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
    parser.add_argument("ids", nargs="*", help="one or more main suite case IDs (default: all 100 cases)")
    parser.add_argument("--quick", action="store_true", help="replay cases 01 and 02 in each category (20 cases)")
    parser.add_argument("--jobs", type=int, default=3, choices=range(1, 9), help="number of concurrent processes")
    parser.add_argument("--trim", action="store_true", help="also remove one key at a time and check the results (slow)")
    parser.add_argument("--show", action="store_true", help="show the LCD and raw objects after two matching reads")
    args = parser.parse_args()
    if args.quick and args.ids:
        parser.error("--quick cannot be combined with explicit case IDs")
    cases = entries(HERE.parent / "cases.jsonl")
    paths = entries(HERE.parent / "paths.jsonl")
    refs = reference(HERE / "frames.jsonl")
    if len(cases) != 100 or cases.keys() != refs.keys() or not cases.keys() <= paths.keys():
        raise ValueError("Incomplete case IDs in the main suite, key paths or reference frames")
    ids = args.ids or [k for k in cases if not args.quick or k.endswith(("-01", "-02"))]
    if not set(ids) <= cases.keys() or len(ids) != len(set(ids)):
        parser.error("Specify unique ROM case IDs from the main suite")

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
                failures.append(f"{cid} checkpoint count changed")
                continue
            count += len(frames)
            for i, (actual, expected) in enumerate(zip(frames, baseline)):
                location = "initial state" if i == 0 else f"segment {i}"
                changes = [k for k in actual if actual[k] != expected[k]]
                if changes:
                    failures.append(f"{cid} {location} differs in {', '.join(changes)}")
                if changes or args.show:
                    print(cid, location, "RPL", actual["rpl"], "paper", actual["paper"])
                    print(screen(actual["lcd"]), flush=True)
        if failures:
            raise ValueError("\n".join(failures))
        print(f"The LCD, RPL objects and paper matched the reference at {count} checkpoints across {len(ids)} cases.", flush=True)
        if args.trim:
            deletions = entries(HERE / "deletions.jsonl")
            for cid in ids:
                result = trim(probe, paths[cid], refs[cid]["frames"], pool)
                print(json.dumps(result), flush=True)
                if result != deletions[cid]:
                    raise ValueError(f"{cid} single-key deletion results differ from the reference")


if __name__ == "__main__":
    try:
        main()
    except (OSError, ValueError, KeyError, RuntimeError, subprocess.SubprocessError, zlib.error) as exc:
        sys.exit(f"ROM replay failed: {exc}")
