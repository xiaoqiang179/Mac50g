#!/bin/sh
# Exercise both the executable and the versioned text protocol.
set -eu
if [ "$#" -gt 1 ]; then
    echo "Usage: smoke-test.sh [MAC50G_ROOT]" >&2
    exit 2
fi
here=$(CDPATH='' cd "$(dirname "$0")" && pwd)
root=${1:-$here/../..}
revision=$(git -C "$root" rev-parse --short=7 HEAD)
work=$(mktemp -d "${TMPDIR:-/tmp}/mac50g-legacy-check.XXXXXXXX")
trap 'rm -rf "$work"' EXIT
runner=$(TMPDIR="$work" "$here/build-legacy-trace.sh" "$root")

# LC followed by GOSUB checks nibble order, stack order and cumulative cycles.
"$runner" 31ab7000 02 >"$work/out"
diff -u - "$work/out" <<EOF
saturn-cpu 1 31AB7000 2 mac50g-$revision legacy
step=1 pc=0 next=4 cycles=4 total=4 a=0 b=0 c=ba d=0 r0=0 r1=0 r2=0 r3=0 r4=0 d0=0 d1=0 p=0 carry=0 decimal=0 status=0 hst=0 rstk=0,0,0,0,0,0,0,0 sleep=0
step=2 pc=4 next=8 cycles=12 total=16 a=0 b=0 c=ba d=0 r0=0 r1=0 r2=0 r3=0 r4=0 d0=0 d1=0 p=0 carry=0 decimal=0 status=0 hst=0 rstk=8,0,0,0,0,0,0,0 sleep=0
EOF

expect_failure() {
    expected=$1
    shift
    status=0
    "$runner" "$@" >"$work/out" 2>"$work/err" || status=$?
    if [ "$status" -ne "$expected" ] || [ ! -s "$work/err" ]; then
        echo "Expected diagnostic and exit $expected, got $status for arguments: $*" >&2
        exit 1
    fi
    if [ "$expected" -eq 2 ]; then
        test ! -s "$work/out"
    else
        # These cases fail before the second instruction retires.
        test "$(wc -l <"$work/out")" -eq 2
    fi
}

expect_failure 2
expect_failure 2 20 1 extra
for program in '' 0x20 '2 0' 2G; do
    expect_failure 2 "$program" 1
done
for limit in '' 0 +1 -1 ' 1' 1.0 1025 18446744073709551616; do
    expect_failure 2 20 "$limit"
done
maximum=$(awk 'BEGIN { for (i = 0; i < 2048; ++i) printf "2A" }')
"$runner" "$maximum" 1024 >"$work/out"
test "$(wc -l <"$work/out")" -eq 1025
expect_failure 2 "${maximum}0" 1
expect_failure 1 2A 2
grep -q 'outside the program' "$work/err"
expect_failure 1 80720 2
grep -q 'sleep=1$' "$work/out"
grep -q 'shut down' "$work/err"
echo "Legacy trace smoke tests passed for mac50g-$revision."
