# Satoru Player

Private, framework-independent TypeScript web player and a Vercel-ready playground.

## Develop

```sh
npm ci
npm run dev -- --port 3000
npm run build
```

The playground builds to `site/`. The library builds separately to `dist/` with TypeScript declarations. The package is marked private to prevent accidental npm publication. Keep the GitHub repository private if the source should remain private; this setting does not change GitHub visibility.

## Use in another project

Build this package and install it as a private workspace dependency or distribute its built package through your private registry. Git installs need a build step first; no compiled artifacts are committed.

```ts
import { SatoruPlayer } from '@satoru-tv/player';
import '@satoru-tv/player/style.css';

const player = new SatoruPlayer(document.querySelector('#video')!, {
  source: {
    src: 'https://your-server.example/master.m3u8',
    type: 'hls', // optional for URLs ending in .m3u8; set for extensionless streams
    title: 'My video',
    metadata: ['2025', 'HD'], // optional labels supplied by your app
  },
  onError: message => console.error(message),
});

await player.load({
  src: 'https://your-server.example/video.mp4',
  subtitles: [{ src: 'https://your-server.example/en.vtt', label: 'English', language: 'en' }],
});
// player.play(); player.pause();
// When unmounting:
player.destroy();
```

## Playback behavior

- Direct MP4 uses the browser media element and does not load hls.js.
- HLS dynamically imports hls.js for explicit quality, audio, and subtitle selection on Media Source capable browsers. Native HLS is a fallback.
- Audio and quality menus appear only for multiple discovered tracks/levels. Subtitles appear when at least one subtitle track exists, with an Off option.
- HLS subtitles come from the manifest. External WebVTT subtitles are supported for direct files.
- Native MP4 audio selection depends on the browser exposing `audioTracks`. Multiple embedded MP4 tracks cannot be guaranteed across browsers; package multi-audio content as HLS for reliable web selection.
- Native HLS fallback may not expose manual quality selection. Codecs, DRM, and native platform limitations still apply. DRM, DASH, downloads, casting, native TV apps, and a content catalog are not implemented.
- Finite videos support seeking. Live streams can play, but DVR seeking is not implemented.
- HTTP(S) URLs must be accessible to the browser. Use HTTPS from HTTPS deployments. HLS manifests, segments, keys, and WebVTT files need correct CORS headers. No proxy or credentials are stored by the demo.
- Phone and TV buttons preview web layouts; they do not emulate device codecs or certify TV hardware. White overlay controls put audio, subtitles, and quality along the bottom, with a combined language/subtitle panel and playback speed in top-right settings; optional `onBack` displays a back button. Pass `tv: true` or call `setTVMode(true)` to enable spatial remote navigation. In TV mode, arrows move focus; on sliders, left/right adjusts the value; on track selectors, left/right changes the selected option and up/down moves focus. Enter activates buttons and Back/Escape closes panels. Outside TV mode: focus the player, Space/Enter to toggle, arrows to seek/change volume, F fullscreen, M mute. Native controls retain standard keyboard behavior.

Current production build: library JS about 6.2 kB gzip, CSS about 3.1 kB gzip, plus separately loaded hls.js about 187 kB gzip when HLS is used. App builds include hls.js as its own lazy chunk; consumers need a bundler that preserves dynamic imports for the same behavior.

## Test

```sh
npx playwright install chromium
npm test
# Or use an existing browser:
PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH=/usr/bin/chromium npm test
```

Tests verify direct-file engine loading, HLS quality/audio/subtitle discovery with deterministic manifests, source reset, invalid URL handling, and mobile overflow. Manifest fixtures verify control discovery, not decoded HLS media playback. Test real sources on target browsers/devices before production use.

## Deploy the demo on Vercel

1. Import `satoru-tv/player` into your Vercel account using its GitHub integration. Grant Vercel repository access if private.
2. Use the repository root. `vercel.json` already selects Vite, `npm run build`, and `site` as output.
3. Deploy. No API keys or environment variables are needed for public sample streams.
4. GitHub pushes will trigger deployments after the integration is configured. Enable deployment protection if this test app should be private: a private GitHub repository alone does not make the deployed website private.

The demo references third-party public samples from W3C, Shaka, and Mux. Availability and CORS policies can change. Never paste private service API keys into the URL field or client code. Signed video URLs are visible to the browser by design.

### TV interface

Optional `onPreviousEpisode` and `onNextEpisode` callbacks display episode buttons. The center control toggles play/pause. `servers: [{ label, source }]` supplies actual playback alternatives for the top-right Servers panel. Optional `onFavorite` receives watchlist toggles; the host app owns persistence. Casting is not implemented. The demo uses the server icon in the top-right position rather than displaying an inactive cast control. TV behavior is browser-tested with keyboard events, not certified on TV hardware.

Scene previews: supply `source.thumbnails: [{ time: 0, src: "/scene-0.jpg" }]` in seconds. Thumbnail buttons seek and highlight the active scene. A source without images hides the strip. Optional `source.titleLogo` uses a supplied image in place of the text title. The Sintel demo includes real sampled frames; external MKV sources need their own thumbnail assets.
