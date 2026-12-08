# OpenCloud for muOS

OpenCloud Handheld is an experimental native SDL2 app for the Anbernic RG35XX Pro
running MustardOS. The browser preview displays the same 640 × 480 renderer as
the handheld build. The handheld app runs without a browser.

## Install on the RG35XX Pro

1. Download `OpenCloud-muOS.muxapp` from the
   [handheld release](https://github.com/sebastianmiletic/opencloud/releases/tag/muos-v0.1.1).
2. Copy the archive into the SD card's `ARCHIVE` directory. Eject the card safely.
3. In muOS, open **Applications → Archive Manager**, select the archive, and
   confirm installation. Return to **Applications** and open **OpenCloud**.
4. Enable Wi-Fi for the online catalog. From Home, press **R1** to open the
   sample film library. Big Buck Bunny streams in 480p. To play your own files,
   put MP4, MKV, WebM or MOV files in a `videos` directory inside the installed
   OpenCloud application directory. These appear in the same library.

Use the D-pad or either stick to move, **A** to select, **B** to go back,
**X** to save titles, and **Y** to open search. Search uses an on-screen
keyboard. In the player, **A** pauses or resumes, **B** closes the player, and
left/right seek through videos on demand.

## Link your OpenCloud account

On the handheld, open **Saved → Sign in**. On a phone or laptop, open
[OpenCloud handheld sign-in](https://opencloud-web.onrender.com/handheld/sign-in),
enter the code from the handheld, and sign in. The code expires after five
minutes. **Saved** then shows **Continue Watching** and **My Collection**.
Select an entry from Continue Watching to open its saved movie or exact
episode. That action requires a compatible stream on the handheld. When
connected, exiting video playback saves its checkpoint to your account.

## Playback and coverage

Find movies and series from Home or Search. Series still support episode and
season selection. The native player handles direct media and HLS. Movie and
episode playback uses the configured OpenCloud download catalog with sources at
480p or below. Website-only embedded players and desktop settings are outside
this build. Without an account, saved titles and resume positions are local to
the handheld.

Sports shows soccer and NBA, WNBA, NFL, NHL and MLB scores, standings and
available ESPN clips. Press **X** on Sports to switch views. The Football
standings and highlights use the Premier League. Soccer uses
OpenCloud's existing stream lookup. The other leagues use the sports broadcast
catalog when a matching game feed is available. Score-only events remain
score-only. Limit feeds on the handheld to compatible SD versions where possible.

The 100–200 MB playback budget is a target for the app and decoder combined.
Playback uses a 640 × 360 video surface, capped decoder threads, and a small
audio queue. The package is cross-compiled for ARM64 against the muOS SDL2 ABI.
Physical playback, audio and peak resident memory still need verification on
the RG35XX Pro.

## Preview and build

Install Node, a C compiler, SDL2 and FFmpeg on the preview computer, then run
`handheld/preview.sh` and open <http://localhost:1446/>. Arrow keys, Enter,
Escape, X, Y and mouse clicks are supported in the preview.

To make a muOS archive, point `MUOS_SDL_HEADERS` to the directory containing
`SDL.h` and `MUOS_SDL_LIBRARY` to the firmware's ARM64
`libSDL2-2.0.so.0`. Run `handheld/build-muos.sh` with Zig 0.15 on PATH,
or set `ZIG` to the executable. The package uses the firmware's SDL2 and curl
and includes a pinned ARM64 FFmpeg runtime with its upstream license and
attribution. The runtime is a separate process. The FFmpeg binary and matching
build references are available from
[ffmpeg-static b6.0](https://github.com/eugeneware/ffmpeg-static/releases/tag/b6.0).
The bundled Inter font is licensed under the SIL Open Font License.

After running on the handheld, measure the `VmRSS` fields of both
`opencloud` and its `ffmpeg` child in `/proc/<pid>/status` while a movie and
a live match are playing. Startup and first-frame checks are insufficient for
the playback budget.
