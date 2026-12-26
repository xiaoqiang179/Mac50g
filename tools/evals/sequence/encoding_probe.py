"""Check sequence encoding in isolated HP 50g processes and return only observed RPL and paper data."""
from concurrent.futures import ThreadPoolExecutor
import json
import sys
import tempfile

from tools.evals.rom import replay


def main():
    with tempfile.TemporaryDirectory() as directory:
        probe = replay.build(directory)

        def capture(row):
            # Cold-start each input path. Read idle state, LCD, stack objects, and paper twice after each segment.
            try:
                frames = probe.run(["seven", "three", "enter"], row["segments"])
            except Exception as error:
                raise RuntimeError(f'{row["label"]} could not capture stable evidence') from error
            # Status pixels must remain unchanged. Pixels alone cannot identify a mode by name.
            initial = frames[0]["lcd"][:131]
            if any(frame["lcd"][:131] != initial for frame in frames):
                raise ValueError(f'{row["label"]} pixels changed in the top eight LCD rows')
            return [{"rpl": frame["rpl"], "paper": frame["paper"]} for frame in frames]

        with ThreadPoolExecutor(max_workers=4) as pool:
            json.dump(list(pool.map(capture, json.load(sys.stdin))), sys.stdout)


if __name__ == "__main__":
    main()
