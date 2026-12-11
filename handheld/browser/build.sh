#!/bin/sh
# Package the installer, a verified Debian ARM64 base and the gamepad bridge.
set -eu
cd "$(dirname "$0")"
output=${1:?Usage: build.sh /absolute/path/OpenCloud-Browser-muOS.tar.gz}
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
target="$work/OpenCloud-Browser"
mkdir "$target"
"${ZIG:-zig}" cc -target aarch64-linux-musl -mcpu=cortex_a53 -O2 -s \
    -Wall -Wextra -Werror gamepad.c -o "$target/opencloud-gamepad"
cp install.sh launch.sh opencloud.conf firefox-user.js "$target/"
python3 fetch-runtime.py "$target/debian-arm64.tar.gz"
tar -C "$work" -czf "$output" OpenCloud-Browser
printf '%s\n' "$output"
