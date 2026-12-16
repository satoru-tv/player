import { test, expect, type Page } from '@playwright/test';

const clips = [1, 2, 3].map(i => ({ src: `/media/clip-${i}.mkv`, type: 'mkv', title: `Clip ${i}`, ...(i === 2 ? { thumbnailVtt: '/previews/episode.vtt' } : {}) }));
const fixture = { autoThumbnails: false, kind: 'series', tv: true, source: clips[1], servers: [{ label: 'Principal · demo local', source: clips[1] }], series: { episodes: clips, index: 1 } };
async function open(page: Page, started = false) {
  await page.route('**/config/player.json', route => route.fulfill({ json: fixture })); await page.goto('/');
  if (started) {
    await expect(page.locator('movi-player')).toHaveAttribute('src', /clip-2\.mkv$/, { timeout: 30000 });
    await page.locator('.sp-play').click();
    await expect(page.locator('.satoru-player')).not.toHaveClass(/sp-not-started/);
    await page.locator('movi-player').evaluate((v: any) => { v.pause(); v.currentTime = 0; });
  }
}

async function apply(page: Page, config: unknown) {
  await page.locator('#config-json').fill(JSON.stringify({ autoThumbnails: false, ...(config as object) }));
  await page.getByRole('button', { name: 'Aplicar configuración', exact: true }).click();
}

test('Movi discovers embedded MKV tracks, switches them, and plays subtitles', async ({ page }) => {
  await open(page);
  const media = page.locator('movi-player');
  await expect(page.locator('#track-info')).toHaveText('Detectados: 2 audios · 2 subtítulos', { timeout: 30000 });
  await page.getByRole('button', { name: 'Language and subtitles', exact: true }).click();
  const es = page.locator('.sp-audio-list').getByRole('radio', { name: 'Español', exact: true });
  await es.click();
  await expect.poll(() => media.evaluate((v: any) => v.audioTracks.find((t: any) => t.enabled)?.language)).toBe('spa');
  const spanishSub = page.locator('.sp-subtitles-list').getByRole('radio', { name: 'Español', exact: true });
  await spanishSub.click();
  await expect.poll(() => media.evaluate((v: any) => v.player.trackManager.getActiveSubtitleTrack()?.language)).toBe('spa');
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Play', exact: true }).click();
  await expect.poll(() => media.evaluate((v: any) => v.currentTime)).toBeGreaterThan(0.2);
  await expect(media.locator('.movi-subtitle-overlay')).toContainText(/Español|Puedes|Vista/, { timeout: 5000 });
});

test('episode buttons load real neighboring sources and respect playlist boundaries', async ({ page }) => {
  await open(page);
  await expect(page.locator('movi-player')).toHaveAttribute('src', /\/media\/clip-2\.mkv$/, { timeout: 30000 });
  await page.getByRole('button', { name: 'Previous episode', exact: true }).click();
  await expect(page.locator('movi-player')).toHaveAttribute('src', /\/media\/clip-1\.mkv$/);
  await expect(page.getByRole('button', { name: 'Previous episode', exact: true })).toBeHidden();
  await page.getByRole('button', { name: 'Next episode', exact: true }).click();
  await expect(page.locator('movi-player')).toHaveAttribute('src', /\/media\/clip-2\.mkv$/);
});

test('WebVTT storyboard resolves relative images and supports seek and sprites', async ({ page }) => {
  await open(page, true);
  await expect(page.locator('.sp-scene')).toHaveCount(8, { timeout: 30000 });
  await expect(page.locator('.sp-scene img').first()).toHaveAttribute('src', /previews\/episode-01.jpg/);
  await expect.poll(() => page.locator('movi-player').evaluate((v: any) => v.readyState), { timeout: 30000 }).toBeGreaterThanOrEqual(2);
  await page.getByRole('button', { name: 'Seek to 0:07', exact: true }).click();
  await expect.poll(() => page.locator('movi-player').evaluate((v: any) => v.currentTime)).toBeGreaterThanOrEqual(6.9);
  await page.route('**/sprite.vtt', route => route.fulfill({ contentType: 'text/vtt', body: 'WEBVTT\n\n00:00:00.000 --> 00:00:05.000\n/previews/episode-01.jpg#xywh=10,10,100,50\n' }));
  await apply(page, { source: { src: '/media/clip-1.mkv', thumbnailVtt: '/sprite.vtt' }, tv: true });
  await expect(page.locator('.sp-scene')).toHaveCount(1);
  await page.locator('.sp-play').click();
  await expect(page.locator('.sp-sprite')).toBeVisible();
  await expect.poll(() => page.locator('.sp-sprite img').evaluate((img: HTMLImageElement) => img.style.left)).toBe('-10%');
});

test('remote navigation moves focus, selects a server, and Back closes the panel', async ({ page }) => {
  await open(page);
  await expect(page.locator('.sp-spinner')).toBeHidden({ timeout: 30000 });
  await page.getByRole('button', { name: 'Play', exact: true }).focus();
  await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('button', { name: 'Next episode', exact: true })).toBeFocused();
  await page.getByRole('button', { name: 'Servers', exact: true }).focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: 'Principal · demo local', exact: true })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(page.locator('.sp-server-panel')).toBeHidden();
  await expect(page.getByRole('button', { name: 'Play', exact: true })).toBeFocused();
});

test('invalid JSON is rejected without replacing the current source', async ({ page }) => {
  await open(page);
  await expect(page.locator('movi-player')).toHaveAttribute('src', /\/media\/clip-2\.mkv$/, { timeout: 30000 });
  await apply(page, { source: { src: 'javascript:alert(1)' } });
  await expect(page.getByRole('alert')).toContainText('HTTP(S)');
  await expect(page.locator('movi-player')).toHaveAttribute('src', /\/media\/clip-2\.mkv$/);
  await page.locator('#config-json').fill('{ broken json');
  await page.getByRole('button', { name: 'Aplicar configuración', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('JSON inválido');
});

test('HLS detects quality choices and keeps the same public control surface', async ({ page }) => {
  await page.route('https://test-streams.mux.dev/**', route => route.fulfill({ contentType: 'application/vnd.apple.mpegurl', body: route.request().url().endsWith('x36xhzz.m3u8') ? '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=800000,RESOLUTION=640x360\nlow.m3u8\n#EXT-X-STREAM-INF:BANDWIDTH=2000000,RESOLUTION=1280x720\nhigh.m3u8\n' : '#EXTM3U\n#EXT-X-TARGETDURATION:10\n#EXT-X-MEDIA-SEQUENCE:0\n#EXT-X-ENDLIST\n' }));
  await open(page); await apply(page, { kind: 'movie', source: { src: 'https://test-streams.mux.dev/x36xhzz/x36xhzz.m3u8', type: 'hls' } });
  await page.getByRole('button', { name: 'Quality', exact: true }).click();
  await page.getByRole('radio', { name: '360p', exact: true }).click();
  await expect(page.getByRole('radio', { name: '360p', exact: true })).toHaveAttribute('aria-checked', 'true');
  await expect(page.locator('.satoru-player')).toHaveCount(1);
});

test('phone layout fits the viewport and exposes the JSON editor', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await open(page);
  await expect(page.locator('#track-info')).toHaveText('Detectados: 2 audios · 2 subtítulos', { timeout: 30000 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.getByRole('button', { name: 'Language and subtitles', exact: true }).click();
  await expect(page.locator('.sp-language-panel')).toBeVisible();
  expect(await page.locator('.sp-language-panel').evaluate(el => { const r = el.getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth; })).toBe(true);
  await page.screenshot({ path: 'test-results/json-player-phone.png', fullPage: true });
});


test('one-track files hide selectors and JSON can add an external subtitle', async ({ page }) => {
  await open(page);
  await apply(page, { source: { src: '/media/single.mp4' }, tv: true });
  await expect(page.locator('#track-info')).toHaveText('Detectados: 1 audios · 0 subtítulos', { timeout: 30000 });
  await expect(page.getByRole('button', { name: 'Language and subtitles', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Language and subtitles', exact: true })).toBeEnabled();
  await expect(page.getByRole('button', { name: 'Quality', exact: true })).toBeHidden();
  await apply(page, { source: { src: '/media/single.mp4', subtitles: [{ src: '/media/es.vtt', label: 'Español externo', language: 'es' }] }, tv: true });
  await page.getByRole('button', { name: 'Language and subtitles', exact: true }).click();
  await page.locator('.sp-subtitles-list').getByRole('radio', { name: 'Español', exact: true }).click();
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Play', exact: true }).click();
  await expect(page.locator('movi-player').locator('.movi-subtitle-overlay')).toContainText(/Español|Puedes|Vista/, { timeout: 10000 });
});


test('loading uses only a spinner and episode links remain usable next to the storyboard', async ({ page }) => {
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  await page.route('**/clip-2.mkv', async route => { await gate; await route.continue().catch(() => {}); });
  await open(page);
  await expect(page.locator('.sp-spinner')).toBeVisible({ timeout: 30000 });
  await expect(page.locator('.sp-message')).toBeEmpty();
  await expect(page.getByRole('button', { name: 'Previous episode', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Next episode', exact: true })).toBeVisible();
  expect(await page.locator('.sp-controls').evaluate(el => el.querySelector('.sp-episode-row')?.nextElementSibling?.classList.contains('sp-filmstrip'))).toBe(true);
  await page.getByRole('button', { name: 'Previous episode', exact: true }).click();
  release();
  await expect(page.locator('movi-player')).toHaveAttribute('src', /clip-1\.mkv$/);
  await expect(page.locator('#track-info')).toHaveText('Detectados: 2 audios · 2 subtítulos', { timeout: 30000 });
  await page.locator('movi-player').evaluate(el => el.dispatchEvent(new CustomEvent('errordisplay', { detail: { message: 'This is taking too long to load. Check your connection, then try again.' } })));
  await expect(page.locator('.sp-spinner')).toBeVisible();
  await expect(page.locator('.sp-message')).toBeEmpty();
  await expect(page.locator('#status')).not.toContainText('Check your connection');
});

test('movie JSON omits series and VTT; linked episode JSON loads supplied URLs', async ({ page }) => {
  await open(page);
  await apply(page, { kind: 'movie', source: { src: '/media/clip-1.mkv' }, tv: true });
  await expect(page.locator('.sp-episode-row')).toBeHidden();
  await expect(page.locator('.sp-filmstrip')).toBeHidden();
  await expect(page.getByRole('button', { name: 'Language and subtitles', exact: true })).toBeVisible();
  await apply(page, { kind: 'series', source: { src: '/media/clip-1.mkv' }, series: { next: { src: '/media/clip-3.mkv' } }, tv: true });
  await expect(page.getByRole('button', { name: 'Previous episode', exact: true })).toBeHidden();
  await page.getByRole('button', { name: 'Next episode', exact: true }).click();
  await expect(page.locator('movi-player')).toHaveAttribute('src', /clip-3\.mkv$/);
  await expect(page.getByRole('button', { name: 'Next episode', exact: true })).toBeHidden();
  await page.getByRole('button', { name: 'Previous episode', exact: true }).click();
  await expect(page.locator('movi-player')).toHaveAttribute('src', /clip-1\.mkv$/);
  await apply(page, { kind: 'movie', source: { src: '/media/clip-1.mkv' }, series: { next: { src: '/media/clip-2.mkv' } } });
  await expect(page.getByRole('alert')).toContainText('Una película');
});


test('public page has one JSON and Blade Runner, without example selectors', async ({ page }) => {
  await page.route('https://cold-eu-par-2.gofile.io/**', route => route.abort());
  await page.goto('/');
  await expect(page.locator('#config-json')).toHaveValue(/Blade Runner 2049/);
  await expect(page.locator('.satoru-player')).toHaveCount(1);
  await expect(page.locator('#example')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Servers', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Add to watchlist', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Language and subtitles', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Quality', exact: true })).toBeHidden();
  await expect(page.locator('.sp-episode-row')).toBeHidden();
});


async function ready(page: Page, started = false) {
  await open(page, started);
  await expect(page.locator('.sp-spinner')).toBeHidden({ timeout: 30000 });
  await expect(page.locator('#track-info')).toHaveText('Detectados: 2 audios · 2 subtítulos');
}

test('center icon accepts long and repeated clicks while time updates', async ({ page }) => {
  await ready(page);
  const media = page.locator('movi-player');
  for (let i = 0; i < 3; i++) {
    await page.getByRole('button', { name: 'Play', exact: true }).click();
    await expect.poll(() => media.evaluate((v: any) => v.paused)).toBe(false);
    const button = page.getByRole('button', { name: 'Pause', exact: true });
    const box = (await button.boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.waitForTimeout(450);
    await page.mouse.up();
    await expect.poll(() => media.evaluate((v: any) => v.paused)).toBe(true);
  }
});

test('outside clicks close every menu without toggling playback', async ({ page }) => {
  await ready(page);
  const media = page.locator('movi-player');
  for (const name of ['Language and subtitles', 'Servers', 'Settings']) {
    await page.getByRole('button', { name, exact: true }).click();
    await page.locator('.sp-surface').click({ position: { x: 10, y: 200 } });
    await expect(page.getByRole('button', { name, exact: true })).toHaveAttribute('aria-expanded', 'false');
    await expect.poll(() => media.evaluate((v: any) => v.paused)).toBe(true);
  }
  await page.getByRole('button', { name: 'Play', exact: true }).click();
  await page.getByRole('button', { name: 'Language and subtitles', exact: true }).click();
  await page.getByRole('button', { name: 'Enter fullscreen', exact: true }).click();
  await expect(page.locator('.sp-language-panel')).toBeHidden();
  expect(await page.evaluate(() => document.fullscreenElement)).toBe(null);
  await expect.poll(() => media.evaluate((v: any) => v.paused)).toBe(false);
  await page.getByRole('button', { name: 'Pause', exact: true }).click();
  await expect.poll(() => media.evaluate((v: any) => v.paused)).toBe(true);
});

test('playing controls hide on idle, wake on movement, and stay open for menus', async ({ page }) => {
  await ready(page);
  const root = page.locator('.satoru-player');
  await page.getByRole('button', { name: 'Play', exact: true }).click();
  const box = (await root.boundingBox())!;
  await page.mouse.move(box.x + 10, box.y + box.height / 3);
  await expect(root).toHaveClass(/sp-controls-hidden/, { timeout: 6000 });
  await page.mouse.move(box.x + 20, box.y + box.height / 3);
  await expect(root).not.toHaveClass(/sp-controls-hidden/);
  await page.getByRole('button', { name: 'Language and subtitles', exact: true }).click();
  await page.mouse.move(box.x + 10, box.y + box.height / 3);
  await page.waitForTimeout(3300);
  await expect(root).not.toHaveClass(/sp-controls-hidden/);
  await expect(page.locator('.sp-language-panel')).toBeVisible();
  await page.locator('.sp-surface').click({ position: { x: 10, y: 150 } });
  await page.getByRole('button', { name: 'Pause', exact: true }).click();
  await page.waitForTimeout(3300);
  await expect(root).not.toHaveClass(/sp-controls-hidden/);
});

test('remote wake reveals controls before OK can pause', async ({ page }) => {
  await ready(page);
  await page.getByRole('button', { name: 'Play', exact: true }).click();
  await page.mouse.move(0, 0);
  await expect(page.locator('.satoru-player')).toHaveClass(/sp-controls-hidden/);
  await page.keyboard.press('Enter');
  await expect(page.locator('.satoru-player')).not.toHaveClass(/sp-controls-hidden/);
  await expect.poll(() => page.locator('movi-player').evaluate((v: any) => v.paused)).toBe(false);
  await expect(page.locator('.satoru-player')).toHaveClass(/sp-controls-hidden/, { timeout: 6000 });
  await page.keyboard.press('Enter');
  await expect(page.locator('.satoru-player')).not.toHaveClass(/sp-controls-hidden/);
  await page.keyboard.press('Enter');
  await expect.poll(() => page.locator('movi-player').evaluate((v: any) => v.paused)).toBe(true);
});

test('touch wakes hidden controls without pausing; a visible center tap pauses', async ({ browser }) => {
  const context = await browser.newContext({ baseURL: 'http://127.0.0.1:3000', hasTouch: true, viewport: { width: 390, height: 844 } });
  const page = await context.newPage();
  await open(page);
  await expect(page.locator('.sp-spinner')).toBeHidden({ timeout: 30000 });
  await page.getByRole('button', { name: 'Play', exact: true }).tap();
  await expect(page.locator('.satoru-player')).toHaveClass(/sp-controls-hidden/, { timeout: 6000 });
  const surface = (await page.locator('.sp-surface').boundingBox())!;
  await page.touchscreen.tap(surface.x + 5, surface.y + surface.height / 2);
  await expect(page.locator('.satoru-player')).not.toHaveClass(/sp-controls-hidden/);
  await expect.poll(() => page.locator('movi-player').evaluate((v: any) => v.paused)).toBe(false);
  await page.getByRole('button', { name: 'Pause', exact: true }).tap();
  await expect.poll(() => page.locator('movi-player').evaluate((v: any) => v.paused)).toBe(true);
  await context.close();
});

test('automatic frames are decoded without VTT and never move main playback', async ({ page }) => {
  test.setTimeout(90000);
  await open(page);
  await apply(page, { autoThumbnails: true, source: { src: '/media/clip-1.mkv' }, tv: true });
  await page.locator('.satoru-player').scrollIntoViewIfNeeded();
  await expect(page.locator('.sp-scene')).toHaveCount(8, { timeout: 30000 });
  await expect(page.locator('.sp-filmstrip img[src^="blob:"]').first()).toHaveAttribute('src', /^blob:/, { timeout: 60000 });
  await expect.poll(() => page.locator('.sp-filmstrip img[src^="blob:"]').first().evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth > 0)).toBe(true);
  expect(await page.locator('movi-player').evaluate((v: any) => v.currentTime)).toBe(0);
  expect(await page.locator('movi-player').evaluate((v: any) => v.paused)).toBe(true);
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.locator('.sp-scene')).toHaveCount(4);
  await apply(page, { autoThumbnails: false, source: { src: '/media/clip-3.mkv' } });
  await expect(page.locator('.sp-filmstrip')).toBeHidden();
  await expect(page.locator('movi-player')).toHaveAttribute('src', /clip-3\.mkv$/);
});

test('HLS image track is detected and sprites are used without JSON thumbnails', async ({ page }) => {
  await open(page);
  await apply(page, { autoThumbnails: true, source: { src: '/media/hls/master.m3u8', type: 'hls' } });
  await page.locator('.satoru-player').scrollIntoViewIfNeeded();
  await expect(page.locator('.sp-filmstrip .sp-sprite')).toHaveCount(8, { timeout: 30000 });
  await expect(page.locator('.sp-filmstrip img').first()).toHaveAttribute('src', /\/media\/hls\/images.jpg$/);
  await expect.poll(() => page.locator('.sp-filmstrip img').last().evaluate((img: HTMLImageElement) => img.style.left)).toBe('-100%');
  expect(await page.locator('.satoru-player>video').evaluate((v: HTMLVideoElement) => v.currentTime)).toBe(0);
});

test('HLS without an image track generates frames using an isolated reader', async ({ page }) => {
  test.setTimeout(60000);
  await open(page);
  await apply(page, { autoThumbnails: true, source: { src: '/media/hls/stream.m3u8', type: 'hls' } });
  await page.locator('.satoru-player').scrollIntoViewIfNeeded();
  await expect(page.locator('.sp-filmstrip img[src^="blob:"]').first()).toHaveAttribute('src', /^blob:/, { timeout: 45000 });
  await expect.poll(() => page.locator('.sp-filmstrip img[src^="blob:"]').first().evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth > 0)).toBe(true);
  expect(await page.locator('.satoru-player>video').evaluate((v: HTMLVideoElement) => v.currentTime)).toBe(0);
  expect(await page.locator('.satoru-player>video').evaluate((v: HTMLVideoElement) => v.paused)).toBe(true);
});

test('aspect menu applies all four modes to Movi and native HLS', async ({ page }) => {
  await ready(page);
  await page.getByRole('button', { name: 'Aspect ratio', exact: true }).click();
  for (const [name, value] of [['Fill · llenar y recortar', 'cover'], ['Stretch · estirar', 'fill'], ['Zoom · acercar', 'zoom'], ['Fit · imagen completa', 'contain']]) {
    await page.getByRole('radio', { name, exact: true }).click();
    expect(await page.locator('movi-player').evaluate((v: any) => v.objectFit)).toBe(value);
    await expect(page.getByRole('radio', { name, exact: true })).toHaveAttribute('aria-checked', 'true');
  }
  await page.locator('.sp-surface').click({ position: { x: 10, y: 150 } });
  await expect(page.locator('.sp-aspect-panel')).toBeHidden();
  await apply(page, { source: { src: '/media/hls/stream.m3u8', type: 'hls' }, aspect: 'stretch' });
  await expect(page.locator('.satoru-player>video')).toHaveCSS('object-fit', 'fill');
  await page.getByRole('button', { name: 'Aspect ratio', exact: true }).click();
  await page.getByRole('radio', { name: 'Zoom · acercar', exact: true }).click();
  expect(await page.locator('.satoru-player>video').evaluate((v: HTMLVideoElement) => v.style.transform)).toBe('scale(1.2)');
});

test('preview scheduler queues only visible times and revokes evicted blobs', async ({ page }) => {
  await ready(page);
  const result = await page.evaluate(async () => {
    const { AutomaticPreviews } = await import('/src/previews.ts');
    let inFlight = 0, maxInFlight = 0, live = 0, maxLive = 0;
    const calls: number[] = [];
    const create = URL.createObjectURL.bind(URL), revoke = URL.revokeObjectURL.bind(URL);
    URL.createObjectURL = blob => { live++; maxLive = Math.max(live, maxLive); return create(blob); };
    URL.revokeObjectURL = url => { live--; revoke(url); };
    let done: (() => void) | undefined;
    const previews = new AutomaticPreviews({ cacheMaxEntries: 24, discover: async () => [], frame: async (time: number) => { inFlight++; maxInFlight = Math.max(maxInFlight, inFlight); calls.push(time); await new Promise(resolve => setTimeout(resolve, 2)); inFlight--; return new Blob(['preview'], { type: 'image/jpeg' }); }, update: (_: number[], entries: unknown[], pending: boolean) => { if (!pending && entries.length) done?.(); } });
    try {
      for (const anchor of [0, 300, 600, 900, 1200]) await new Promise<void>(resolve => { done = resolve; previews.window(anchor, 7200, 8); });
      const first = calls.slice(0, 8); previews.destroy();
      return { maxInFlight, live, maxLive, first, count: calls.length };
    } finally { previews.destroy(); URL.createObjectURL = create; URL.revokeObjectURL = revoke; }
  });
  expect(result.maxInFlight).toBe(1);
  expect(result.maxLive).toBeLessThanOrEqual(25);
  expect(result.live).toBe(0);
  expect(result.first).toEqual([0, 15, 30, 45, 60, 75, 90, 105]);
  expect(result.count).toBe(40);
});

test('desktop hover highlights the pointed frame with a time badge and arrow without seeking', async ({ page }) => {
  await ready(page, true);
  const frame = page.getByRole('button', { name: 'Seek to 0:07', exact: true });
  await frame.hover();
  await expect(frame).toHaveClass(/sp-scene-preview/);
  await expect(page.locator('.sp-scene-preview')).toHaveCount(1);
  await expect(frame.locator('.sp-scene-time')).toHaveText('0:07');
  expect(await frame.evaluate(el => getComputedStyle(el, '::after').borderTopColor)).toBe('rgb(255, 255, 255)');
  expect(await page.locator('movi-player').evaluate((v: any) => v.currentTime)).toBe(0);
  await page.screenshot({ path: 'test-results/refined-hover.png' });
  await page.mouse.move(0, 0);
  await expect(frame).not.toHaveClass(/sp-scene-preview/);
});

test('TV arrows preview a focused frame and OK commits the seek', async ({ page }) => {
  await ready(page, true);
  await page.locator('.sp-scene').first().focus();
  await page.keyboard.press('ArrowRight');
  await expect(page.locator('.sp-scene').nth(1)).toBeFocused();
  await expect(page.locator('.sp-scene').nth(1)).toHaveClass(/sp-scene-preview/);
  expect(await page.locator('movi-player').evaluate((v: any) => v.currentTime)).toBe(0);
  await page.keyboard.press('Enter');
  await expect.poll(() => page.locator('movi-player').evaluate((v: any) => v.currentTime)).toBeGreaterThanOrEqual(1.7);
});

test('progress hover previews, click seeks and plays, and remote navigation skips it', async ({ page }) => {
  await open(page, true);
  await expect(page.locator('.sp-scene')).toHaveCount(8);
  const bar = page.getByRole('progressbar', { name: 'Playback progress' });
  await bar.hover();
  await expect(page.locator('.sp-scene-preview')).toHaveCount(1);
  await expect(bar).not.toHaveAttribute('tabindex', '0');
  await bar.click();
  await expect.poll(() => page.locator('movi-player').evaluate((v: any) => v.currentTime)).toBeGreaterThan(6);
  await expect.poll(() => page.locator('movi-player').evaluate((v: any) => v.paused)).toBe(false);
  await page.locator('.sp-language').focus();
  await page.keyboard.press('ArrowUp');
  await expect(page.locator('.sp-scene:focus')).toHaveCount(1);
  await page.locator('.sp-language').focus();
  await expect(page.locator('.sp-language')).toHaveCSS('background-color', 'rgb(255, 255, 255)');
  await expect(page.locator('.sp-language')).toHaveCSS('color', 'rgb(17, 17, 17)');
  const style = await page.locator('.sp-language').evaluate(el => { const s = getComputedStyle(el); return { background: s.backgroundColor, color: s.color, outline: s.outlineStyle, shadow: s.boxShadow, transform: s.transform }; });
  expect(style).toEqual({background:'rgb(255, 255, 255)',color:'rgb(17, 17, 17)',outline:'none',shadow:'none',transform:'none'});
});

test('quality button hides for single-rendition HLS and appears only for real alternatives', async ({ page }) => {
  await open(page);
  await apply(page, { source: { src: '/media/hls/stream.m3u8', type: 'hls' } });
  await expect(page.locator('.satoru-player>video')).toHaveJSProperty('readyState', 4);
  await expect(page.getByRole('button', { name: 'Quality', exact: true })).toBeHidden();
});

test('flat servers start with the first URL and retain shared presentation on switch', async ({ page }) => {
  await open(page);
  await apply(page, { kind: 'movie', title: 'Shared title', metadata: ['2026', 'PG-13'], contentWarnings: ['Violencia'], servers: [
    { label: 'First', src: '/media/clip-1.mkv', type: 'mkv', metadata: ['1080p'] },
    { label: 'Second', src: '/media/clip-3.mkv', type: 'mkv', metadata: ['720p'] }
  ] });
  await expect(page.locator('movi-player')).toHaveAttribute('src', /clip-1.mkv$/);
  await expect(page.locator('.sp-title')).toHaveText('Shared title');
  await expect(page.locator('.sp-metadata')).toHaveText('2026PG-13Violencia');
  await page.locator('.sp-servers').click();
  await page.getByRole('button', { name: 'Second · 720p', exact: true }).click();
  await expect(page.locator('movi-player')).toHaveAttribute('src', /clip-3.mkv$/);
  await expect(page.locator('.sp-title')).toHaveText('Shared title');
  await expect(page.locator('.sp-metadata')).not.toContainText('720p');
});

test('logo and backdrop remain before first playback, metadata badges match, and resume starts at supplied time', async ({ page }) => {
  await open(page);
  await apply(page, { title: 'Fallback title', logo: '/branding/blade-runner-logo.svg', poster: '/branding/blade-runner-backdrop.jpg', year: 2017, startTime: 5, metadata: ['R'], contentWarnings: ['Violencia'], servers: [{ label: 'Principal', src: '/media/clip-1.mkv', type: 'mkv' }] });
  await expect(page.locator('.sp-title-logo')).toBeVisible();
  await expect(page.locator('.sp-title')).toBeHidden();
  await expect(page.locator('.sp-poster')).toBeVisible();
  await expect.poll(() => page.locator('movi-player').evaluate((v: any) => v.currentTime)).toBeGreaterThanOrEqual(4.9);
  await expect(page.locator('.sp-metadata')).toHaveText('2017RViolencia');
  const badges = await page.locator('.sp-metadata span').evaluateAll(nodes => nodes.map(n => { const s = getComputedStyle(n); return [s.backgroundColor, s.borderRadius, s.borderTopWidth]; }));
  expect(badges[0]).toEqual(badges[2]);
  await page.locator('.sp-play').click();
  await expect(page.locator('.sp-poster')).toBeHidden();
  await expect.poll(() => page.locator('movi-player').evaluate((v: any) => v.currentTime)).toBeGreaterThan(5);
  await page.locator('.sp-play').click();
  await expect(page.locator('.sp-poster')).toBeHidden();
});


test('previews preload behind the poster, appear after playback, and language labels are clean', async ({ page }) => {
  await open(page);
  await apply(page, { poster: '/branding/blade-runner-backdrop.jpg', servers: [{ label: 'Principal', src: '/media/clip-2.mkv', type: 'mkv', thumbnailVtt: '/previews/episode.vtt' }] });
  await expect(page.locator('.sp-scene')).toHaveCount(8);
  await expect(page.locator('.sp-filmstrip')).toBeHidden();
  await page.locator('.sp-language').click();
  await expect(page.locator('.sp-audio-list').getByRole('radio', { name: 'Español', exact: true })).toBeVisible();
  await expect(page.locator('.sp-audio-list').getByRole('radio', { name: 'Inglés', exact: true })).toBeVisible();
  await expect(page.locator('.sp-subtitles-list').getByRole('radio', { name: 'Español', exact: true })).toHaveCount(1);
  await expect(page.locator('.sp-audio-list')).not.toContainText(/Track|Pista|tono de prueba/);
  await page.keyboard.press('Escape');
  await page.locator('.sp-play').click();
  await expect(page.locator('.sp-filmstrip')).toBeVisible();
  await page.locator('.sp-play').click();
  await expect(page.locator('.sp-filmstrip')).toBeVisible();
  await expect(page.locator('.sp-tools svg').first()).toHaveCSS('width', '20px');
  await expect(page.locator('.sp-fullscreen svg')).toHaveCSS('width', '20px');
});


test('subtitle language deduplication selects full dialogue instead of a forced variant', async ({ page }) => {
  await open(page);
  await apply(page, { servers: [{ label: 'Principal', src: '/media/single.mp4', subtitles: [
    { src: '/media/es.vtt', language: 'es', label: 'Español forced mínimos' },
    { src: '/media/es.vtt', language: 'es', label: 'Español Español completo' },
    { src: '/media/es.vtt', language: 'en', label: 'English English' }
  ] }] });
  await expect(page.locator('#track-info')).toHaveText('Detectados: 1 audios · 2 subtítulos');
  await page.locator('.sp-language').click();
  const spanish = page.locator('.sp-subtitles-list').getByRole('radio', { name: 'Español', exact: true });
  await expect(spanish).toHaveCount(1);
  await expect(spanish).toHaveAttribute('data-value', '0');
  await expect.poll(() => page.locator('movi-player').evaluate((v: any) => v.getSubtitleLangs()[0].label)).toBe('Español Español completo');
  await spanish.click();
  await expect.poll(() => page.locator('movi-player').evaluate((v: any) => v.getSubtitleLangs().findIndex((t: any) => t.active))).toBe(0);
});

test('rendered video keeps moving through hover exit and pause/resume with automatic previews', async ({ page }) => {
  test.setTimeout(60000);
  await open(page);
  await apply(page, { autoThumbnails: true, servers: [{ label: 'Principal', src: '/media/clip-1.mkv', type: 'mkv' }] });
  await expect.poll(() => page.locator('movi-player').evaluate((v: any) => v.readyState), { timeout: 30000 }).toBeGreaterThanOrEqual(2);
  await page.locator('movi-player').evaluate((v: any) => {
    const core = v.player, frame = core.getPreviewFrame.bind(core);
    (window as any).previewOverlap = 0;
    core.getPreviewFrame = (...args: any[]) => { if (!v.paused) (window as any).previewOverlap++; return frame(...args); };
  });
  await page.locator('.sp-play').click();
  await expect(page.locator('.sp-play')).toHaveAttribute('aria-label', 'Pause');
  const health = () => page.locator('movi-player').evaluate((v: any) => ({ frames: v.player.getRenderHealth()?.framesPresented ?? 0, time: v.currentTime }));
  const before = await health();
  const bar = page.locator('.sp-seek');
  for (const position of [0.9, 0.2, 0.8, 0.4]) {
    const box = (await bar.boundingBox())!;
    await page.mouse.move(box.x + box.width * position, box.y + box.height / 2, { steps: 5 });
    await page.mouse.move(0, 0);
  }
  await expect.poll(async () => (await health()).frames).toBeGreaterThan(before.frames + 5);
  await expect.poll(async () => (await health()).time).toBeGreaterThan(before.time + 0.3);
  await page.locator('.satoru-player').hover();
  await page.locator('.sp-play').click();
  await expect.poll(() => page.locator('movi-player').evaluate((v: any) => v.paused)).toBe(true);
  await page.locator('.sp-play').click();
  await expect(page.locator('.sp-play')).toHaveAttribute('aria-label', 'Pause');
  const resumed = await health();
  await expect.poll(async () => (await health()).frames, { timeout: 10000 }).toBeGreaterThan(resumed.frames + 5);
  expect(await page.evaluate(() => (window as any).previewOverlap)).toBe(0);
});


test('worker thumbnails decode concurrently with rendered video and a bar click seeks immediately', async ({ page }) => {
  test.setTimeout(90000);
  await open(page);
  await apply(page, { autoThumbnails: false, servers: [{ label: 'Principal', src: '/media/clip-1.mkv', type: 'mkv' }] });
  await expect.poll(() => page.locator('movi-player').evaluate((v: any) => v.readyState), { timeout: 30000 }).toBeGreaterThanOrEqual(2);
  await page.locator('.sp-play').click();
  await expect.poll(() => page.locator('movi-player').evaluate((v: any) => v.paused)).toBe(false);
  const result = await page.evaluate(async () => {
    const { FilePreviewReader } = await import('/src/previews.ts');
    const media = document.querySelector('movi-player') as any;
    const reader = new FilePreviewReader(new URL('/media/clip-2.mkv', location.href).href);
    const before = media.player.getRenderHealth().framesPresented;
    try {
      const blob = await reader.frame(7);
      const during = { frames: media.player.getRenderHealth().framesPresented, paused: media.paused };
      const bitmap = blob ? await createImageBitmap(blob) : null;
      const size = bitmap ? { width: bitmap.width, height: bitmap.height } : null;
      bitmap?.close();
      return { blob: !!blob, before, during, size };
    } finally { reader.destroy(); }
  });
  expect(result.blob).toBe(true);
  expect(result.size?.width).toBe(240);
  expect(result.during.paused).toBe(false);
  expect(result.during.frames).toBeGreaterThan(result.before);
  await page.locator('.satoru-player').hover();
  const bar = page.locator('.sp-seek'), box = (await bar.boundingBox())!;
  await page.mouse.click(box.x + box.width * 0.5, box.y + box.height / 2);
  await expect.poll(() => page.locator('movi-player').evaluate((v: any) => v.currentTime)).toBeGreaterThanOrEqual(6.8);
  await expect.poll(() => page.locator('movi-player').evaluate((v: any) => v.paused)).toBe(false);
  const frames = await page.locator('movi-player').evaluate((v: any) => v.player.getRenderHealth().framesPresented);
  await expect.poll(() => page.locator('movi-player').evaluate((v: any) => v.player.getRenderHealth().framesPresented)).toBeGreaterThan(frames + 4);
});


test('timeline preview stays under the mouse while crossing up into its frame, then returns to playback', async ({ page }) => {
  await open(page, true);
  const bar = page.locator('.sp-seek'), strip = page.locator('.sp-filmstrip');
  const bounds = (await bar.boundingBox())!, pointerX = bounds.x + bounds.width * .75;
  await page.mouse.move(pointerX, bounds.y + bounds.height / 2);
  const selected = page.locator('.sp-scene-preview');
  await expect(selected).toHaveCount(1);
  const target = await selected.getAttribute('data-time');
  const frame = (await selected.boundingBox())!;
  expect(pointerX).toBeGreaterThanOrEqual(frame.x - 5);
  expect(pointerX).toBeLessThanOrEqual(frame.x + frame.width + 5);
  const arrowX = await selected.evaluate(el => { const rect = el.getBoundingClientRect(), arrow = getComputedStyle(el, '::after'); return rect.left + parseFloat(arrow.left); });
  expect(Math.abs(arrowX - pointerX)).toBeLessThan(12);
  const film = (await strip.boundingBox())!;
  await page.mouse.move(pointerX, (film.y + film.height + bounds.y) / 2);
  await page.waitForTimeout(240);
  await expect(selected).toHaveAttribute('data-time', target!);
  await page.mouse.move(pointerX, frame.y + frame.height / 2, { steps: 5 });
  await page.waitForTimeout(240);
  await expect(selected).toHaveAttribute('data-time', target!);
  expect(await page.locator('movi-player').evaluate((v: any) => v.currentTime)).toBe(0);
  await page.screenshot({ path: 'test-results/pinned-mouse-preview.png' });
  const root = (await page.locator('.satoru-player').boundingBox())!;
  await page.mouse.move(root.x + 20, root.y + 20);
  await expect(page.locator('.satoru-player')).not.toHaveClass(/sp-pointer-preview/);
  await expect(page.locator('.sp-scene-preview')).toHaveCount(0);
  await expect(page.locator('.sp-scene-current')).toHaveAttribute('data-time', '0');
});


test('a stationary pointer preview keeps playing controls visible until leaving the preview area', async ({ page }) => {
  await ready(page);
  await page.locator('.sp-play').click();
  await page.locator('.sp-seek').hover();
  await page.waitForTimeout(3300);
  await expect(page.locator('.satoru-player')).not.toHaveClass(/sp-controls-hidden/);
  await expect(page.locator('.satoru-player')).toHaveClass(/sp-pointer-preview/);
  await page.mouse.move(0, 0);
  await expect(page.locator('.satoru-player')).not.toHaveClass(/sp-pointer-preview/);
});


test('desktop hover keeps all eight generated frame slots on screen at left, middle and right', async ({ page }) => {
  test.setTimeout(90000);
  await open(page);
  await apply(page, { autoThumbnails: true, servers: [{ label: 'Principal', src: '/media/clip-1.mkv', type: 'mkv' }] });
  await expect.poll(() => page.locator('movi-player').evaluate((v: any) => v.readyState), { timeout: 30000 }).toBeGreaterThanOrEqual(2);
  await page.locator('.sp-play').click();
  await expect(page.locator('.sp-filmstrip')).toBeVisible();
  const bar = (await page.locator('.sp-seek').boundingBox())!;
  for (const fraction of [.05, .5, .95]) {
    await page.mouse.move(bar.x + bar.width * fraction, bar.y + bar.height / 2);
    await expect(page.locator('.sp-scene')).toHaveCount(8);
    const layout = await page.locator('.sp-filmstrip').evaluate(strip => {
      const bounds = strip.getBoundingClientRect();
      return Array.from(strip.querySelectorAll('.sp-scene')).map(frame => { const r = frame.getBoundingClientRect(); return { left: r.left - bounds.left, right: r.right - bounds.right }; });
    });
    expect(layout).toHaveLength(8);
    for (const frame of layout) { expect(frame.left).toBeGreaterThanOrEqual(-6); expect(frame.right).toBeLessThanOrEqual(6); }
  }
  await expect(page.locator('.sp-scene img[src^="blob:"]')).toHaveCount(8, { timeout: 60000 });
});

test('hover window fills eight positions around the pointed slot rather than moving cards offscreen', async ({ page }) => {
  await open(page);
  const result = await page.evaluate(async () => {
    const { AutomaticPreviews } = await import('/src/previews.ts');
    let times: number[] = [];
    const previews = new AutomaticPreviews({ discover: async () => [], frame: async () => null, update: (positions: number[]) => { times = positions; } });
    previews.setActive(false);
    const windows = [0, 4, 7].map(slot => { previews.window(7080, 7200, 8, slot); return { times: [...times], slot }; });
    previews.window(1, 2, 8, 4); const short = [...times];
    previews.destroy(); return { windows, short };
  });
  for (const window of result.windows) { expect(window.times).toHaveLength(8); expect(window.times[window.slot]).toBe(7080); }
  expect(result.short).toHaveLength(8);
});


test('preview cache reuses the same images after visiting more than 24 other frames', async ({ page }) => {
  await open(page);
  const result = await page.evaluate(async () => {
    const { AutomaticPreviews } = await import('/src/previews.ts');
    const calls: number[] = []; let entries: any[] = [], done: (() => void) | undefined;
    const previews = new AutomaticPreviews({ discover: async () => [], frame: async (time: number) => { calls.push(time); return new Blob(['cached-frame']); }, update: (_: number[], frames: any[], pending: boolean) => { entries = frames; if (!pending) done?.(); } });
    const visit = (anchor: number) => new Promise<void>(resolve => { done = resolve; previews.window(anchor, 7200, 8); });
    await visit(0); const first = entries.map(frame => frame.src);
    for (const anchor of [600, 1200, 1800, 2400, 3000, 3600]) await visit(anchor);
    const beforeReturn = calls.length;
    await visit(0);
    const reused = entries.map(frame => frame.src);
    const afterReturn = calls.length;
    previews.destroy(); return { first, reused, beforeReturn, afterReturn };
  });
  expect(result.beforeReturn).toBe(56);
  expect(result.afterReturn).toBe(result.beforeReturn);
  expect(result.reused).toEqual(result.first);
});

test('preview cache evicts old blobs within its byte budget and frees them on destroy', async ({ page }) => {
  await open(page);
  const result = await page.evaluate(async () => {
    const { AutomaticPreviews } = await import('/src/previews.ts');
    const create = URL.createObjectURL.bind(URL), revoke = URL.revokeObjectURL.bind(URL);
    const sizes = new Map<string, number>(); let bytes = 0, peak = 0, done: (() => void) | undefined;
    URL.createObjectURL = blob => { const url = create(blob); sizes.set(url, blob.size); bytes += blob.size; peak = Math.max(peak, bytes); return url; };
    URL.revokeObjectURL = url => { bytes -= sizes.get(url) || 0; sizes.delete(url); revoke(url); };
    const previews = new AutomaticPreviews({ cacheMaxBytes: 96, discover: async () => [], frame: async () => new Blob(['12345678']), update: (_: number[], entries: unknown[], pending: boolean) => { if (!pending && entries.length) done?.(); } });
    try {
      for (const anchor of [0, 600, 1200, 1800]) await new Promise<void>(resolve => { done = resolve; previews.window(anchor, 7200, 8); });
      const resident = bytes; previews.destroy(); return { resident, released: bytes, peak };
    } finally { previews.destroy(); URL.createObjectURL = create; URL.revokeObjectURL = revoke; }
  });
  expect(result.resident).toBeLessThanOrEqual(96);
  expect(result.peak).toBeLessThanOrEqual(104);
  expect(result.released).toBe(0);
});

test('only the current preview window finishes in background while playing controls are hidden', async ({ page }) => {
  test.setTimeout(90000);
  await open(page);
  await page.evaluate(async () => {
    const { FilePreviewReader } = await import('/src/previews.ts');
    const frame = FilePreviewReader.prototype.frame;
    (window as any).hiddenPreviewCompletions = 0;
    FilePreviewReader.prototype.frame = async function(time: number) {
      await new Promise(resolve => setTimeout(resolve, 650));
      const blob = await frame.call(this, time);
      if (blob && document.querySelector('.satoru-player.sp-controls-hidden')) (window as any).hiddenPreviewCompletions++;
      return blob;
    };
  });
  await apply(page, { autoThumbnails: true, servers: [{ label: 'Principal', src: '/media/clip-1.mkv', type: 'mkv' }] });
  await expect.poll(() => page.locator('movi-player').evaluate((v: any) => v.readyState), { timeout: 30000 }).toBeGreaterThanOrEqual(2);
  await page.locator('.sp-play').click();
  await expect(page.locator('.sp-play')).toHaveAttribute('aria-label', 'Pause');
  await page.mouse.move(0, 0);
  await expect(page.locator('.satoru-player')).toHaveClass(/sp-controls-hidden/);
  await expect(page.locator('.sp-scene img[src^="blob:"]')).toHaveCount(8, { timeout: 60000 });
  expect(await page.evaluate(() => (window as any).hiddenPreviewCompletions)).toBeGreaterThan(0);
  await expect.poll(() => page.locator('movi-player').evaluate((v: any) => v.player.getRenderHealth().framesPresented)).toBeGreaterThan(5);
});


test('mouse hover fills every control and menu option white in browser mode while frames remain visible', async ({ page }) => {
  await ready(page, true);
  await page.locator('#remote').click();
  await expect(page.locator('.satoru-player')).not.toHaveClass(/sp-tv/);
  await expect(page.locator('.sp-filmstrip')).toBeVisible();
  for (const selector of ['.sp-back', '.sp-favorite', '.sp-servers', '.sp-aspect', '.sp-settings', '.sp-play', '.sp-previous', '.sp-next', '.sp-language', '.sp-fullscreen']) {
    const button = page.locator(selector);
    await button.hover();
    await expect(button).toHaveCSS('background-color', 'rgb(255, 255, 255)');
    await expect(button).toHaveCSS('color', 'rgb(17, 17, 17)');
    await expect(button).toHaveCSS('transform', 'none');
  }
  await page.locator('.sp-language').click();
  const audio = page.locator('.sp-audio-list button').first();
  await audio.hover();
  await expect(audio).toHaveCSS('background-color', 'rgb(255, 255, 255)');
  await expect(audio).toHaveCSS('color', 'rgb(17, 17, 17)');
  await page.locator('.sp-servers').click();
  const server = page.locator('.sp-server-list button').first();
  await server.hover();
  await expect(server).toHaveCSS('background-color', 'rgb(255, 255, 255)');
  await page.locator('.sp-aspect').click();
  const fit = page.locator('[data-aspect=fill]');
  await fit.hover();
  await expect(fit).toHaveCSS('background-color', 'rgb(255, 255, 255)');
  await expect(fit).toHaveCSS('color', 'rgb(17, 17, 17)');
  await page.keyboard.press('Escape');
  await page.locator('.sp-scene').nth(3).hover();
  await expect(page.locator('.sp-scene').nth(3).locator('.sp-scene-time')).toHaveCSS('background-color', 'rgb(255, 255, 255)');
  await expect(page.locator('.sp-scene')).toHaveCount(8);
  await page.screenshot({ path: 'test-results/smooth-browser-hover.png' });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await expect(page.locator('.sp-language')).toHaveCSS('transition-duration', '0s');
});
