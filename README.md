# Satoru Player

One private TypeScript player, with a JSON configuration and a custom cinematic interface. Movi Player handles direct files (MKV/MP4, embedded audio/subtitles) through its WebAssembly/WebCodecs engine. HLS uses a lazily loaded hls.js engine behind the same controls.

## Run

```sh
npm ci
npm run dev -- --port 3000
npm run build
```

The demo builds to `site/`; the reusable library builds to `dist/`. `private: true` prevents accidental npm publication. The GitHub repository and deployed demo have independent access settings.

## Configure one player

```ts
import { SatoruPlayer } from '@satoru-tv/player';
import '@satoru-tv/player/style.css';

const player = new SatoruPlayer(document.querySelector('#player')!, {
  onError: message => console.error(message),
  onTracks: counts => console.log(counts),
  onBack: () => history.back(),
  onFavorite: selected => saveToYourWatchlist(selected),
});
await player.configure(config); // parsed JSON object
// await player.load(source); await player.play(); player.pause();
// player.setTVMode(true);
// player.destroy(); // on unmount
```

`configure` validates before replacing the active source. The page loads exactly one configuration from `public/config/player.json` (Blade Runner 2049). There are no example/source preset selectors. The editable JSON field applies changes to the same player instance. Set `watchlist: false` to hide the optional list control. Servers come only from the JSON server list.

```json
{
  "kind": "movie",
  "tv": true,
  "watchlist": true,
  "logo": "https://your-cdn.example/logo.png",
  "title": "My movie",
  "poster": "https://your-cdn.example/backdrop.jpg",
  "year": 2026,
  "startTime": 0,
  "metadata": ["1h 40m", "PG-13"],
  "contentWarnings": ["Violence", "Smoking"],
  "servers": [
    {
      "label": "Primary",
      "src": "https://your-cdn.example/movie.mkv",
      "type": "mkv",
      "metadata": ["1080p", "5.1"],
      "thumbnailVtt": "https://your-cdn.example/storyboard.vtt"
    }
  ]
}
```

The first server starts playback. Each server directly contains its playable URL, optional type, technical metadata, subtitles and thumbnail data. General title/logo/poster, metadata and content warnings stay at the top level and persist when switching servers. Server metadata appears in the server menu, not the title header. The format is never automatically shown in the header. `logo` takes priority; optional `title` is its fallback. Neither is required. Content warnings are supplied by your app, not inferred from the video. Legacy `source` and nested server `source` inputs remain accepted for existing integrations.

Server `type` is optional (`auto`, `mkv`, `mp4`, `hls`). Use `hls` for extensionless manifest URLs. Relative URLs resolve against the page.

Use `kind: "movie"` for films; episode navigation is rejected on movies. For a series, use `kind: "series"` with one of these two navigation forms:

```json
{
  "kind": "series",
  "source": { "src": "https://your-cdn.example/episode-2.mkv" },
  "series": {
    "previous": { "src": "https://your-cdn.example/episode-1.mkv", "title": "Episode 1" },
    "next": { "src": "https://your-cdn.example/episode-3.mkv", "title": "Episode 3" }
  }
}
```

Alternatively use `series: { episodes: Source[], index: 1 }`. The indexed episode becomes the active source. Do not combine a queue with previous/next links. Missing neighbors hide their buttons. With explicit links, navigating creates a return link to the episode you came from; for a longer sequence, supply the full episode queue or update the JSON from your app. Legacy top-level `episodes`/`episodeIndex` remain supported but cannot be mixed with `series`.

Episode buttons sit directly above the frame strip inside the bottom control group, independently of loading/error overlays. Without an explicit VTT/thumbnail array, automatic previews are enabled. Existing HLS image tracks or chapter images exposed by the engine are preferred; otherwise only the visible time window is decoded. An inaccessible/invalid VTT falls back to automatic previews. Loading and transient timeout hints use only a spinner, with no connection-check text. The language/subtitle button stays at bottom-left, disabled while no tracks are known, and offers a single discovered audio track as well as multi-track sources. `servers` is an alternative source list, not a list of separate player instances.

Embedded and external subtitles can be selected from the same menu. Standard WebVTT timestamps with and without hours are normalized for Movi 0.4.1.

For external subtitles on direct files, add `source.subtitles: [{ "src": "https://your-cdn.example/en.vtt", "label": "English", "language": "en" }]`. Embedded tracks do not need to be listed in JSON: the engine detects them in the media. The combined language/subtitle panel and quality panel use real track options. The quality control is hidden unless at least two renditions are available; the language menu shows the actual audio tracks, including a single track. No subtitles hides their section.

## WebVTT thumbnails and sprites

`thumbnailVtt` is fetched by the player. Image URLs resolve relative to the VTT file, including redirected response URLs.

```vtt
WEBVTT

00:00:00.000 --> 00:00:10.000
images/scene-1.jpg

00:00:10.000 --> 00:00:20.000
images/sprite.jpg#xywh=240,0,240,135
```

Individual frames and `#xywh=x,y,width,height` sprite crops are supported. Alternatively, supply `source.thumbnails: [{ time: 0, end: 10, src: "/scene.jpg" }]`. Thumbnail buttons seek to their timestamps and highlight the active interval. `thumbnailVtt` is optional. Without explicit assets, the player detects standard HLS `EXT-X-IMAGE-STREAM-INF` image playlists (including `EXT-X-TILES` sprites), engine storyboards, and chapter images exposed by Movi. A cover image alone is not treated as a timed storyboard. Arbitrary MKV file attachments are not exposed by this SDK and are not parsed as thumbnail VTT; those files use generated previews.

When no image data is offered, the player requests up to 8 nearby frames (4 in compact layouts), sequentially. Direct files use a dedicated worker with an independent HTTP source, FFmpeg/WASM memory and software decoder; HLS uses a separate paused low-rendition reader. Main playback is never sought for thumbnail generation. The window follows playback or the seek pointer. It does not call whole-video `generateTimeline`. Generation continues for the current window during playback even with hidden controls, and pauses when the player leaves the viewport, the tab hides, or main playback buffers; one already-running frame may finish. Old queued positions are discarded when the window changes. The per-source in-memory LRU cache retains up to 1,024 entries or 32 MiB of compressed thumbnail blobs; the current requested window is protected. Revisiting a cached time reuses its existing image URL without decoding or downloading video again. Images are revoked on eviction, source change, or destruction. The cache is not persisted across page reloads.

Preview frames can be approximate keyframes and may take time on remote files. They still require metadata, seek indexes, byte ranges, or whole HLS segments as appropriate; one target frame is not one fixed byte request. Linear direct-file sources that report no Range support skip preview decoding. Browser CORS/decode support and server segmentation determine availability. Set `autoThumbnails: false` to disable discovery/generation while retaining explicitly supplied thumbnails.

## Playback and bundle behavior

- Movi Player 0.4.1 is Apache-2.0 licensed. Its slim element and WASM are imported lazily for direct files. Its built-in controls/hotkeys are disabled; Satoru owns the interface and remote navigation. Embedded SRT/ASS and other tracks are decoded/rendered by Movi.
- Movi has substantially more format support than a native video element. That comes with a larger optional download: the current demo's lazy JS engine is about 1.1 MB gzip and WASM about 2.25 MB gzip. Those are not part of the initial UI bundle. The HLS chunk is about 187 kB gzip.
- The library's build externalizes Movi and hls.js. Use a bundler supporting dynamic imports and `?url` WASM assets (Vite is used here). The library's installed runtime dependencies include both. Optional `wasmUrl` on constructor options lets a host serve the WASM separately.
- Raw files can expose multiple audio/subtitle tracks without server conversion. Actual codec/decode performance still depends on the browser/device. Only test results described below have been verified; TV hardware is not certified.
- A single-resolution file does not contain a quality ladder. HLS manifests expose actual renditions for manual quality and Auto selection. JSON metadata does not manufacture renditions.
- Cross-origin media requests need CORS and a reachable URL. Range support enables seeking. A denied/expired URL still needs repair at its origin. Client code cannot make a refused URL playable.
- DRM, casting, offline downloads, and native TV applications are not implemented.

## Remote control

TV mode uses arrows for spatial focus, Enter/OK for activation, and Back/Escape for closing panels. On the seek slider, left/right adjusts the position; up/down leaves it. Menus expose focusable radio choices. Tab/Shift+Tab remain available. A screen-size preview does not emulate device hardware.

## Verification

```sh
npx playwright install chromium
npm test
# Or use an installed browser:
PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH=/usr/bin/chromium npm test
```

Integration tests load a real MKV fixture, verify automatic embedded audio/subtitle detection, change both selections, verify decoded playback and rendered subtitle text, navigate actual episode sources, seek WebVTT thumbnails and sprite crops, validate JSON rejection, check HLS quality discovery, and check phone layout.

The supplied Gofile Blade Runner URL was separately tested in Chromium: playback advanced and its two audio/four subtitle tracks were discovered. This is a point-in-time check, not a guarantee of third-party URL availability.

## Demo assets

The automated integration-test fixture uses three 14-second test clips derived from the publicly available Sintel trailer (© Blender Foundation, [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/), [Sintel](https://durian.blender.org/)). Clips retain the trailer's original English audio; a second, explicitly labeled ES test track contains a generated tone, not Spanish dubbing. Embedded ES/EN captions contain demonstration text rather than a transcript. The test logo and thumbnail/VTT assets exercise configuration fields; they are not loaded by the public movie configuration.

## Vercel

Import the repository using your GitHub integration. `vercel.json` selects Vite, `npm run build`, and `site/`. No API keys are required for the included local assets. The public demo currently publishes through Sites; GitHub pushes require a connected account with write access, and no Vercel connection is configured here.

## Control visibility and clicks

While playing, controls fade after 3 seconds without activity and reappear on pointer movement, touch, or remote/keyboard input. Leaving the player hides them immediately with a mouse. Paused, loading, open menus, slider drags, and hovering top/bottom controls keep the interface available. Idle remote focus is moved to the player region when controls hide; the first OK/arrow reveals controls, and the next activation acts on them. The first touch on a hidden surface reveals controls without pausing. Visible center-button taps/clicks toggle playback.

Clicking outside an open language, quality, server, or settings panel closes it and consumes that click so the underlying video/control does not also activate. Clicking another menu opener switches panels; selecting options inside a panel remains interactive. Satoru owns pointer events over the video, preventing duplicate toggles from the engine. Icon nodes update only on state changes rather than every time tick.

## Aspect menu

The top-right image-fit icon opens Fit (`contain`, whole image), Fill (`cover`, fill with cropping), Stretch (`fill`, distort to fit), and Zoom (enlarged crop). Movi receives its corresponding `objectFit` mode; native HLS uses CSS object-fit and a 1.2× scale for Zoom. Optional JSON `aspect: "fit" | "fill" | "stretch" | "zoom"` sets the initial selection. Aspect changes do not seek or reload the source, and menu dismissal/remote navigation work like the other panels.

A manual Chromium check also generated the first automatic thumbnail from the supplied Gofile movie while main playback remained paused at 0:00; the visible window contained eight targets from 0:00 to 1:45. Requests used file byte ranges rather than a whole-file download. Third-party URL availability remains outside the player.

Timeline previews use compact timestamp badges and a downward pointer on the hovered/focused frame. Mouse hover previews without seeking; remote OK commits; the progress bar previews on hover; clicking it or selecting a thumbnail seeks and plays.

`year` is an optional integer rendered with the same bordered translucent badge as every metadata item and content warning. `poster` is a landscape backdrop URL, held above decoded frames until the first `playing` event; pausing later does not restore it. Optional `startTime` is a nonnegative number of seconds applied after metadata loads, so the first Play continues there. Your application persists and supplies the saved position; the player does not automatically store viewing history. The demo logo is a local typographic SVG and can be replaced with your own logo URL.

The progress bar is a nonfocusable progress indicator, not a slider. It previews on hover and seeks/plays on mouse click, with no native slider tooltip or keyboard focus. Hover highlights the nearby frame above it; timestamps remain inside frames. Remote Up from the bottom controls goes directly to the current preview frame. Button focus uses white fill and dark text/icons without an outer focus ring or enlargement; thumbnail focus retains its white border.

Scene frames preload normally but the filmstrip stays hidden until the first actual `playing` event for each source; pausing afterward keeps it available. Track menus display capitalized language names without repeated names or “Track” labels. Subtitles are grouped by language and prefer a nonforced/full-dialogue track where labels or flags identify it. Track indices remain mapped to the engine. Unknown audio languages display “Idioma no identificado” rather than an invented language.


Generated file previews now run concurrently with playback on a lazy Web Worker using its own byte-range reader, FFmpeg context and software decoder. They never call the playing engine’s preview API, share its demuxer or occupy a second hardware VideoDecoder. One visible-window job runs at a time; worker timeout/source change/destroy terminates its independent requests and work. HLS uses the separate preview video reader. Main Play and seek do not await preview generation. Cached and advertised image tracks retain the same bounded window/cache behavior.

Desktop timeline hover pins the requested time window and aligns the selected preview/arrow above the pointer (clamped at the filmstrip edges). The gap between the bar and frames is part of the hover area: moving upward keeps the same time window and frame layout, including while generated images arrive. Leaving that whole area releases the preview after a short grace period and restores the playback window without seeking. Keyboard navigation releases mouse positioning and retains its regular frame focus behavior.

Desktop hover keeps eight fixed, visible frame cells (four compact) aligned with the progress bar. The pointer chooses which slot anchors the requested time window; neighboring frame times fill the other slots, instead of translating half the strip offscreen. The arrow moves inside its highlighted cell, and the pointer-to-filmstrip handoff stays pinned. Subsecond spacing fills all eight cells on short clips as well.

Mouse hover and remote focus use the same white fill and dark text/icons on controls and menu buttons. Preview images remain visible, with a white border/time badge on hover; their lift is restrained and new images fade in. Timeline pointer changes are coalesced once per animation frame, with the last position flushed before entering the filmstrip. Frames remain available in browser mode. Reduced-motion preferences disable these transitions/fades.
