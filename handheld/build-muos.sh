#!/bin/sh
# Requires Zig and SDL 2.28 headers plus the SDL 2 ARM64 library from muOS.
set -eu
cd "$(dirname "$0")"
: "${MUOS_SDL_HEADERS:?Set MUOS_SDL_HEADERS to the directory containing SDL.h}"
: "${MUOS_SDL_LIBRARY:?Set MUOS_SDL_LIBRARY to muOS libSDL2-2.0.so.0}"
: "${ZIG:=zig}"
output=${1:-"$PWD/../Download Files/OpenCloud-muOS.muxapp"}
scratch=$(mktemp -d)
trap 'find "$scratch" -depth -delete' EXIT
mkdir -p "$scratch/OpenCloud"
target="$scratch/OpenCloud"
set --
if [ -n "${MUOS_PIPEWIRE_INCLUDE:-}" ] || [ -n "${MUOS_PIPEWIRE_LIBRARY:-}" ]; then
    : "${MUOS_PIPEWIRE_INCLUDE:?Set MUOS_PIPEWIRE_INCLUDE to the root of the PipeWire and SPA headers}"
    : "${MUOS_PIPEWIRE_LIBRARY:?Set MUOS_PIPEWIRE_LIBRARY to muOS libpipewire-0.3.so.0}"
    set -- -DOPENCLOUD_PIPEWIRE -I "$MUOS_PIPEWIRE_INCLUDE/pipewire-0.3" \
        -I "$MUOS_PIPEWIRE_INCLUDE/spa-0.2" "$MUOS_PIPEWIRE_LIBRARY" -Wl,--allow-shlib-undefined
fi
"$ZIG" cc -target aarch64-linux-gnu.2.38 -mcpu=cortex_a53 -O2 -s -std=gnu11 \
    -I "$MUOS_SDL_HEADERS" opencloud.c playback.c audio-output.c "$MUOS_SDL_LIBRARY" "$@" -lc -lm -o "$target/opencloud"
cp mux_launch.sh "$target/"
cp vendor/Inter.ttf vendor/Inter-Bold.ttf vendor/Inter-OFL.txt "$target/"
chmod +x "$target/mux_launch.sh" "$target/opencloud"
mkdir -p "$(dirname "$output")"
archive="$scratch/archive.zip"
(cd "$scratch" && zip -q -r "$archive" OpenCloud)
mv "$archive" "$output"
echo "$output"
