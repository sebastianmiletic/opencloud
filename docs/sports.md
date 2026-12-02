# Sports

Open **Sports** from the top bar. Use **Games** to see live fixtures, upcoming games, and recent scores grouped by competition. Use **Highlights** to browse and play ESPN videos by league. The sport and league controls work in both modes.

## Coverage

- Football fixtures, live scores, and streams come from Camel. The featured slot prioritizes major live fixtures, then falls back to an upcoming match.
- Basketball, American football, ice hockey, and baseball fixtures and scores come from ESPN for supported leagues. Available video is indicated on individual games.
- The standings button opens the selected competition where ESPN has a table. From the live player it opens the table for the current match.
- ESPN publishes different video coverage across leagues and regions. Available game highlights are listed first, with analysis labeled separately. Highlight playback uses ESPN's public video file through OpenCloud’s own player.

## Playback

Live football opens in a full-window player with sound enabled. If a browser blocks audible autoplay, use **Play**. The player offers pause, mute, fullscreen, standings, and source selection when multiple feeds exist. Minimize returns you to browsing while the stream continues. Closing playback releases the stream.

Game search covers live and upcoming football fixtures in the provider’s current and next two UTC match days. Upcoming matches open their fixture details. Match times display in your local time zone.

## Development

The Render and Electron servers expose fixed read-only sports routes. Tauri makes the same requests through its native sports command. ESPN provides scores, standings, and metadata for available highlights. The browser loads the selected public ESPN MP4 directly. Live HLS uses the native decoder when available and the bundled HLS library elsewhere.

`npm run check` tests fixture grouping, proxy routes, standings and highlight parsing, HLS failover, and playback progress rules.
