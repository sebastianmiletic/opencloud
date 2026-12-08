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
"$ZIG" cc -target aarch64-linux-gnu.2.38 -mcpu=cortex_a53 -O2 -s -std=c11 \
    -I "$MUOS_SDL_HEADERS" opencloud.c playback.c "$MUOS_SDL_LIBRARY" -lc -lm -o "$target/opencloud"
cp mux_launch.sh "$target/"
cp vendor/Inter.ttf vendor/Inter-Bold.ttf vendor/Inter-OFL.txt "$target/"
if [ -z "${OPENCLOUD_ARM_FFMPEG:-}" ]; then
    # Pin the ARM64 static build by hash. Keep the upstream license with it.
    ffmpeg_base=https://github.com/eugeneware/ffmpeg-static/releases/download/b6.0
    curl -fLSs --max-time 180 "$ffmpeg_base/ffmpeg-linux-arm64.gz" -o "$scratch/ffmpeg.gz"
    printf '%s  %s\n' 2b708b2d15041d2a192c1db24c7a8a1d24f645a8242dce1c744ff2392b86ada1 "$scratch/ffmpeg.gz" | shasum -a 256 -c -
    gzip -dc "$scratch/ffmpeg.gz" > "$target/ffmpeg"
    curl -fLSs --max-time 30 "$ffmpeg_base/linux-arm64.LICENSE" -o "$target/FFmpeg-LICENSE"
    curl -fLSs --max-time 30 "$ffmpeg_base/linux-arm64.README" -o "$target/FFmpeg-README"
else
    cp "$OPENCLOUD_ARM_FFMPEG" "$target/ffmpeg"
    cp "${OPENCLOUD_ARM_FFMPEG_LICENSE:?Provide the FFmpeg runtime license}" "$target/FFmpeg-LICENSE"
    cp "${OPENCLOUD_ARM_FFMPEG_README:?Provide the FFmpeg runtime attribution}" "$target/FFmpeg-README"
fi
chmod +x "$target/mux_launch.sh" "$target/opencloud" "$target/ffmpeg"
mkdir -p "$(dirname "$output")"
archive="$scratch/archive.zip"
(cd "$scratch" && zip -q -r "$archive" OpenCloud)
mv "$archive" "$output"
echo "$output"
