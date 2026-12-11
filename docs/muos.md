# OpenCloud for muOS

OpenCloud Handheld is an experimental native SDL2 app for the Anbernic RG35XX Pro
running muOS or its MustardOS 2606.0 Andromeda build. The browser preview displays the same 640 × 480 renderer as
the handheld build. The handheld app runs without a browser.

## Install on the RG35XX Pro

1. Download `OpenCloud-muOS.muxapp` from the
   [handheld release](https://github.com/sebastianmiletic/opencloud/releases/tag/muos-v0.1.5).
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
Press **R1** in Continue Watching to refresh the account.

## Playback and coverage

Find movies and series from Home or Search. Series still support episode and
season selection. The native player accepts local MP4, MKV, WebM and MOV files,
plus direct media-file URLs and directly playable HLS URLs. FFmpeg must support
the stream's codecs; container names alone do not guarantee playback. Catalog
video sources are limited to 480p or below and the decoded display surface is
640 × 360. These are practical limits, not a promise that every source will
play smoothly.

Plasma and Platinum embed provider pages in a browser. Their iframe/page URLs
are not media URLs the SDL/FFmpeg player can play. This build has no browser
engine. A browser engine has not been benchmarked on the RG35XX Pro, so there is
no evidence here that it would meet the device's memory and playback needs; it
is not included. Use only directly playable media URLs you are authorized to
access. Without an account, saved titles and resume positions are local to the
handheld.

Set `HANDHELD_VIDEO_CATALOG_URL` in the Render environment for OpenCloud's
server to use a direct streaming catalog for films and episodes. The Render
blueprint also declares `MOVIE_DOWNLOAD_CATALOG_URL` as an optional fallback.
An HTTPS catalog can serve `movie/10378.json` or
`tv/42/season/2/episode/3.json`. Each record identifies the exact title and
declares its direct HTTPS variants. The server returns a specific handheld
message when no catalog is configured or when a title has no listed feed.

The catalog must contain a licensed, directly playable source for every movie
and episode you want to watch. OpenCloud's title database supplies artwork and
metadata, not the video itself. Setting the catalog URL alone does not add
video coverage.

```json
{
  "type": "tv",
  "tmdbId": 42,
  "season": 2,
  "episode": 3,
  "sources": [
    { "url": "https://media.example.com/series/42/2/3-360p.m3u8", "height": 360 },
    { "url": "https://media.example.com/series/42/2/3-480p.mp4", "height": 480 }
  ]
}
```

Use authorized media. Prefer single-variant 360p H.264/AAC streams and supply
separate URLs for alternatives. The handheld tries another available feed
when one fails. Titles without a playable feed remain browsable.

Sports shows soccer and NBA, WNBA, NFL, NHL and MLB scores, standings and
available ESPN clips. Press **X** on Sports to switch views. The Football
standings and highlights use the Premier League. Soccer uses
OpenCloud's existing stream lookup. The other leagues use the sports broadcast
catalog when a matching game feed is available. Score-only events remain
score-only. Limit feeds on the handheld to compatible SD versions where possible.

The 100–200 MB playback budget is a target for the app and decoder combined,
not a measured result for this release. The connected handheld reported
MustardOS 2606.0 Andromeda (`db2a3bd0`), ARM64, and 973 MiB total memory; no
OpenCloud playback session or browser-engine benchmark was run during that
connection.
Playback uses a 640 × 360 video surface, capped decoder threads, and bounded
audio and video buffers. The player uses the audio clock to schedule frames
and rebuilds its buffer after a stall. The playback log records late frames,
rebuffering and audio underruns.

## Preview and build

Install Node, a C compiler, SDL2 and FFmpeg on the preview computer, then run
`handheld/preview.sh` and open <http://localhost:1446/>. Arrow keys, Enter,
Escape, X, Y and mouse clicks are supported in the preview.

To make a muOS archive, point `MUOS_SDL_HEADERS` to the directory containing
`SDL.h` and `MUOS_SDL_LIBRARY` to the firmware's ARM64
`libSDL2-2.0.so.0`. Run `handheld/build-muos.sh` with Zig 0.15 on PATH,
or set `ZIG` to the executable. The package uses the muOS firmware's SDL2, curl
and FFmpeg. FFmpeg runs as a separate process and uses the firmware's DNS
resolver.
For the release audio path, also set `MUOS_PIPEWIRE_INCLUDE` to the directory
with `pipewire-0.3` and `spa-0.2` headers and `MUOS_PIPEWIRE_LIBRARY` to the
firmware's ARM64 `libpipewire-0.3.so.0`. These builds send PCM directly to
PipeWire, with SDL audio available as a fallback.
The bundled Inter font is licensed under the SIL Open Font License.

After running on the handheld, measure the `VmRSS` fields of both
`opencloud` and its `ffmpeg` child in `/proc/<pid>/status` while a movie and
a live match are playing. Startup and first-frame checks are insufficient for
the playback budget.

## OpenCloud Browser

This experimental app opens the OpenCloud website in a fullscreen Firefox ESR
session on the RG35XX Pro. Wi-Fi is required for the online catalog. Sign in
using the same OpenCloud account for Collection and Continue Watching. Movies
and series request 480p from Platinum where the provider offers it. Sports
uses the website's existing match feeds.

- D-pad or either stick moves focus. **A** selects and **B** goes back.
- **Y** opens search or the on-screen keyboard for the focused field. Select
  **Done** or press **B** to close the keyboard. Press **A** on a sign-in field
  to type.
- Press **Start + Select** together to return to muOS.

### Build and install

On a computer with Zig and Python 3, run
`handheld/browser/build.sh /absolute/path/OpenCloud-Browser-muOS.tar.gz`.
Transfer the archive to the handheld and run the following as root from a
writable folder with an Internet connection and at least 1.2 GiB free on the
system partition.

```sh
gzip -dc OpenCloud-Browser-muOS.tar.gz | tar -xf -
sh OpenCloud-Browser/install.sh
```

Open **Applications → OpenCloud Browser**. It has its own browser profile and
uses the hosted website, so the website must include the `?muos=1` layout. The
existing **OpenCloud** app remains available for local files and direct streams.
To check the layout with a keyboard, run `npm run dev:web` with the repository's
web environment configured and open `http://127.0.0.1:1420/?muos=1` at 640 × 480.

Firefox and the virtual display server used about 534 MiB of proportional memory
during an initial media test, above the 100–200 MB target. The framebuffer
display completed an authorized 360p test with one dropped frame out of 528.
Provider availability, audio quality and higher resolutions require separate
on-device verification.
