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
  "source": {
    "src": "https://your-cdn.example/movie.mkv",
    "type": "mkv",
    "title": "My movie",
    "titleLogo": "https://your-cdn.example/logo.png",
    "poster": "https://your-cdn.example/poster.jpg",
    "metadata": ["2026", "HD", "5.1", "PG-13"],
    "thumbnailVtt": "https://your-cdn.example/storyboard.vtt"
  },
  "servers": [
    {
      "label": "Primary",
      "source": {"src": "https://your-cdn.example/movie.mkv", "title": "My movie"}
    }
  ]
}
```

Source `type` is optional (`auto`, `mkv`, `mp4`, `hls`). Set `hls` for extensionless manifest URLs. Relative asset URLs resolve against the host page. `titleLogo`, `poster`, `metadata`, and `thumbnailVtt` are optional. Logo images fall back to the accessible title if loading fails. Metadata badges are supplied by your app; they do not change the actual codec, channel count, or quality.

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

Episode buttons sit directly above the frame strip inside the bottom control group, independently of loading/error overlays. No VTT or explicit thumbnail array means no frame strip; an inaccessible/invalid VTT does not enable one. Loading and transient timeout hints use only a spinner, with no connection-check text. The language/subtitle button stays at bottom-left, disabled while no tracks are known, and offers a single discovered audio track as well as multi-track sources. `servers` is an alternative source list, not a list of separate player instances.

Embedded and external subtitles can be selected from the same menu. Standard WebVTT timestamps with and without hours are normalized for Movi 0.4.1.

For external subtitles on direct files, add `source.subtitles: [{ "src": "https://your-cdn.example/en.vtt", "label": "English", "language": "en" }]`. Embedded tracks do not need to be listed in JSON: the engine detects them in the media. The combined language/subtitle panel and quality panel use real track options. The quality control stays visible but disabled when the source has no quality ladder; the language menu shows the actual audio tracks, including a single track. No subtitles hides their section.

## WebVTT thumbnails and sprites

`thumbnailVtt` is fetched by the player. Image URLs resolve relative to the VTT file, including redirected response URLs.

```vtt
WEBVTT

00:00:00.000 --> 00:00:10.000
images/scene-1.jpg

00:00:10.000 --> 00:00:20.000
images/sprite.jpg#xywh=240,0,240,135
```

Individual frames and `#xywh=x,y,width,height` sprite crops are supported. Alternatively, supply `source.thumbnails: [{ time: 0, end: 10, src: "/scene.jpg" }]`. Thumbnail buttons seek to their timestamps and highlight the active interval. Your media pipeline supplies production thumbnails; the player does not download the whole movie to generate a storyboard.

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
