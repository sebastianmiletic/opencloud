# OpenCloud offline downloads for muOS

## CineSrc investigation

CineSrc documents a browser iframe player, a preferred playback resolution, and
a message API for playback controls and progress. The public documentation does
not describe an export endpoint, an offline licence flow, or downloadable
variants. OpenCloud's Platinum provider uses that iframe contract. The muOS
client uses native SDL2 and the firmware's FFmpeg, so it needs a direct media
source. [CineSrc public integration documentation](https://cinesrc.st/docs)

| Question | Finding |
| --- | --- |
| HLS or DASH? | The reported master playlist and its two variants indicate HLS. The reported init MP4 suggests fragmented MP4 inside HLS. This is an inference about the supplied trace. DASH would require evidence such as an MPD manifest. |
| What is delivered? | A normal HLS/fMP4 path is a master manifest, a media playlist, an initialization section, and timestamped media fragments. The JPEG response in this trace is an image by its observed bytes. It does not establish the source of the media playlist or the contents of later responses. |
| Separate audio? | Unknown for this title. An HLS AUDIO rendition group can identify a separate track. Inspect the authorized manifest and the tracks listed in the initialization section to determine whether audio is separate or muxed. |
| Encryption or DRM? | Unknown. An access RPC reporting an active owner is account state. It provides no evidence of a media licence or download rights. For an authorized capture, check HLS key markers, encrypted MP4 track signaling, and browser media-key or licence activity. |
| Media Source Extensions? | Unverified for the active CineSrc player. Browser runtime evidence such as a MediaSource attached to the video and active SourceBuffers would establish MSE. A blob URL alone is inconclusive. |
| Independently accessible segments? | Unverified. A valid response in a normal playback session establishes only that the session could request it. A fragment may also depend on its initialization section and other fragments for decoding. |
| Official download path? | None found in the public integration documentation. A provider-supplied, explicitly download-authorized asset or export interface would change this finding. |

The observations about the sample requests come from the supplied trace. A
static scan of 17 public CineSrc homepage JavaScript chunks found a
`SourceBuffer` reference. This is a library-level signal only, so the
active embed’s MSE use remains unverified. No
authenticated request, key retrieval, segment replay, or reconstruction was
performed. If the provider supplies a download-authorized test title, record only
the normal playback session in DevTools. Preserve the request initiator and
content signatures, redact cookies and tokens, and verify the track layouts with
the authorized sample. [HLS specification](https://www.rfc-editor.org/rfc/rfc8216.html)
· [Media Source Extensions](https://www.w3.org/TR/media-source-1/)
· [Encrypted Media Extensions](https://www.w3.org/TR/encrypted-media-1/)

## Repository assessment

- `handheld/opencloud.c` manages the handheld catalog, controls, and local
  `videos` library. `handheld/playback.c` and `handheld/audio-output.c`
  handle FFmpeg playback, bounded queues and PipeWire audio. Completed
  downloads can use the same local playback path.
- `web/handheld.mjs` resolves exact TMDB movie or episode coordinates to
  direct playback feeds. Streaming and downloading require distinct grants.
  A source may appear in the streaming catalog without being offered in Downloads.
- `js/movie-downloads.js`, `js/movie-download-sources.js` and
  `js/download-storage.js` implement web download lookup, progress,
  cancellation and offline storage. The web path streams into origin-private
  file storage where available. Its compatibility path accumulates chunks to
  build a Blob. Share catalog identity and rights fields with the handheld
  while keeping the ARM64 worker and disk storage native.

## Proposed implementation order

1. **Direct MP4 first.** Use an explicit download catalogue with a source ID,
   exact movie or episode coordinates, permitted quality, expected size,
   rights or attribution, expiry and optional integrity data. Offer 480p by
   default and 720p when provided. Start with self-generated H.264/AAC fixtures
   for both resolutions. Add a rights-cleared film once its source terms have
   been checked.
2. **Durable bounded transfers.** Run one job at a time. Write in chunks to a
   temporary file on the destination volume. Use byte ranges with a strong ETag
   or equivalent version identifier. Verify HTTP 206 and the Content-Range
   before appending. Restart the partial file when the source changed or ignores
   ranges. Persist minimal job state, retry transient failures with backoff,
   stop on entitlement failures, and distinguish pause from delete. Use
   available disk space and expected bytes to enforce a reserve.
3. **Clear HLS VOD second.** Accept explicitly authorized, finite playlists and
   one selected variant. Handle muxed audio or one chosen separate rendition.
   Check media signatures and encryption markers, preserve init sections,
   discontinuities, timestamps, and any byte ranges. Stage completed segments
   incrementally with a source fingerprint so interruptions can resume. Remux
   compatible codecs with a single FFmpeg stream-copy process, validate tracks
   and duration, and atomically publish the MP4. Use completed bytes or media
   time for progress when a usable total exists. Reject encrypted and live
   inputs in this version. Reserve enough disk for the staged media and the
   final MP4 during remux. [FFmpeg stream copy and progress](https://ffmpeg.org/ffmpeg.html)
4. **Integrate native Downloads.** Show a Download action on entitled movie
   and episode pages. Add a quality picker, progress and cancel controls,
   offline library, file sizes and deletion. Gate automatic cleanup behind an
   explicit setting and restrict it to completed OpenCloud downloads. Preserve
   user-imported videos and keep job credentials out of logs.
5. **Release on hardware evidence.** Test 480p and 720p direct files and muxed
   and separate-audio HLS. Interrupt Wi-Fi, cancel and relaunch, reboot,
   change source validators, and exercise low disk space. Validate final files
   with networking disabled, including seeking and episode identity. Measure
   combined app and worker peak RSS and collect playback late-frame and audio
   underrun counters. Keep 480p as the handheld default unless 720p playback is
   proven smooth on the RG35XX Pro.

This plan requires no changes to the browser provider, the existing account
schema, or the handheld decoder.
