"""在隔离的 HP 50g 进程中复核序列编码，只传输实际读回的 RPL 与纸带证据。"""
from concurrent.futures import ThreadPoolExecutor
import json
import sys
import tempfile

from tools.evals.rom import replay


def main():
    with tempfile.TemporaryDirectory() as directory:
        probe = replay.build(directory)

        def capture(row):
            # 每条输入路径单独冷启动。探针对各段末尾的空闲、LCD、栈对象和纸带做双读。
            try:
                frames = probe.run(["seven", "three", "enter"], row["segments"])
            except Exception as error:
                raise RuntimeError(f'{row["label"]} 无法取得稳定证据') from error
            # 状态行像素必须不变，不能仅凭像素猜测某个模式名称。
            initial = frames[0]["lcd"][:131]
            if any(frame["lcd"][:131] != initial for frame in frames):
                raise ValueError(f'{row["label"]} LCD 顶部八行像素发生变化')
            return [{"rpl": frame["rpl"], "paper": frame["paper"]} for frame in frames]

        with ThreadPoolExecutor(max_workers=4) as pool:
            json.dump(list(pool.map(capture, json.load(sys.stdin))), sys.stdout)


if __name__ == "__main__":
    main()
