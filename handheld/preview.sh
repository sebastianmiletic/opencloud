#!/bin/sh
set -eu
cd "$(dirname "$0")"
scratch=$(mktemp -d)
app=
server=
cleanup() {
    if [ -n "$app" ]; then kill "$app" 2>/dev/null || true; fi
    if [ -n "$server" ]; then kill "$server" 2>/dev/null || true; fi
    find "$scratch" -depth -delete
}
trap cleanup EXIT
trap 'exit 130' INT TERM
cc -O2 -std=c11 $(sdl2-config --cflags) opencloud.c playback.c audio-output.c $(sdl2-config --libs) -lm -o "$scratch/opencloud"
mkfifo "$scratch/controls"
ln -s "$PWD/vendor/Inter.ttf" "$PWD/vendor/Inter-Bold.ttf" "$scratch/"
export OPENCLOUD_FRAME="$scratch/frame.bmp" OPENCLOUD_CONTROLS="$scratch/controls"
export OPENCLOUD_API=http://127.0.0.1:1446 OPENCLOUD_STATE="$scratch/preview-state"
node preview/server.mjs "$OPENCLOUD_FRAME" "$OPENCLOUD_CONTROLS" &
server=$!
# Wait for the API listener before the native client's first catalog request.
for i in 1 2 3 4 5 6 7 8 9 10; do
    if curl -fsS "$OPENCLOUD_API/" -o /dev/null 2>/dev/null; then break; fi
    sleep 0.2
done
(cd "$scratch" && export SDL_VIDEODRIVER=dummy SDL_AUDIODRIVER=dummy && exec ./opencloud) &
app=$!
wait "$app"
