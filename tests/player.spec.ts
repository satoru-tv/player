import { test, expect } from '@playwright/test';

test('direct sources keep extra controls hidden and do not load HLS', async ({ page }) => {
  const requests: string[] = [];
  page.on('request', r => requests.push(r.url()));
  await page.goto('/');
  await page.getByRole('button', { name: /The simple one/ }).click();
  await expect(page.locator('video')).toHaveAttribute('src', /trailer.mp4/);
  await expect(page.getByLabel('Audio track', { exact: true })).toBeHidden();
  await expect(page.getByLabel('Quality', { exact: true })).toBeHidden();
  await expect(page.getByLabel('Subtitles', { exact: true })).toBeHidden();
  expect(requests.some(url => /hls[._-]js|hls\.js/.test(url))).toBe(false);
});

test('HLS discovers multiple qualities and resets controls for MP4', async ({ page }) => {
  await page.route('https://test-streams.mux.dev/**', route => {
    if (route.request().url().endsWith('x36xhzz.m3u8')) return route.fulfill({ contentType: 'application/vnd.apple.mpegurl', headers: { 'Access-Control-Allow-Origin': '*' }, body: '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=800000,RESOLUTION=640x360\nlow.m3u8\n#EXT-X-STREAM-INF:BANDWIDTH=2000000,RESOLUTION=1280x720\nhigh.m3u8\n' });
    return route.fulfill({ contentType: 'application/vnd.apple.mpegurl', body: '#EXTM3U\n#EXT-X-TARGETDURATION:10\n#EXT-X-MEDIA-SEQUENCE:0\n#EXT-X-ENDLIST\n' });
  });
  await page.goto('/');
  await page.getByRole('button', { name: /Go with the flow/ }).click();
  const quality = page.getByLabel('Quality', { exact: true });
  await expect(quality).toBeVisible();
  await expect(quality.locator('option')).toHaveText(['Auto', '360p', '720p']);
  await quality.selectOption('0');
  await expect(quality).toHaveValue('0');
  await page.getByRole('button', { name: /The simple one/ }).click();
  await expect(quality).toBeHidden();
});

test('HLS exposes audio languages and subtitles from manifest', async ({ page }) => {
  await page.route('https://storage.googleapis.com/shaka-demo-assets/**', route => {
    if (route.request().url().endsWith('hls.m3u8')) return route.fulfill({ contentType: 'application/vnd.apple.mpegurl', body: '#EXTM3U\n#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="audio",NAME="English",LANGUAGE="en",DEFAULT=YES,AUTOSELECT=YES,URI="en.m3u8"\n#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="audio",NAME="Spanish",LANGUAGE="es",DEFAULT=NO,AUTOSELECT=YES,URI="es.m3u8"\n#EXT-X-MEDIA:TYPE=SUBTITLES,GROUP-ID="subs",NAME="English captions",LANGUAGE="en",DEFAULT=NO,AUTOSELECT=YES,URI="subs.m3u8"\n#EXT-X-STREAM-INF:BANDWIDTH=800000,RESOLUTION=640x360,AUDIO="audio",SUBTITLES="subs"\nvideo.m3u8\n' });
    return route.fulfill({ contentType: 'application/vnd.apple.mpegurl', body: '#EXTM3U\n#EXT-X-TARGETDURATION:10\n#EXT-X-MEDIA-SEQUENCE:0\n#EXT-X-ENDLIST\n' });
  });
  await page.goto('/');
  await page.getByRole('button', { name: /A different language/ }).click();
  await page.getByRole('button', { name: 'Language and subtitles', exact: true }).click();
  const audio = page.getByLabel('Audio track', { exact: true });
  await expect(audio).toBeVisible();
  await expect(audio.locator('option')).toHaveText(['English', 'Spanish']);
  await audio.selectOption('1');
  await expect(audio).toHaveValue('1');
  await expect(page.getByLabel('Subtitles', { exact: true })).toBeVisible();
  await expect(page.getByLabel('Quality', { exact: true })).toBeHidden();
});

test('mobile layout fits and invalid URLs are rejected', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  await page.getByLabel('SOURCE URL', { exact: true }).fill('javascript:alert(1)');
  await page.getByRole('button', { name: 'Load video' }).click();
  await expect(page.getByRole('alert')).toContainText('HTTP or HTTPS');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({ path: 'test-results/mobile.png', fullPage: true });
});


test('TV remote moves focus, selects a server, and closes it with Back', async ({ page }) => {
  await page.route('**/download/direct/**', route => route.abort());
  await page.goto('/');
  await page.getByRole('button', { name: 'TV', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Play', exact: true })).toBeFocused();
  await page.keyboard.press('ArrowUp');
  await expect(page.getByRole('button', { name: 'Play', exact: true })).not.toBeFocused();
  await page.getByRole('button', { name: 'Servers', exact: true }).focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: 'Gofile · EU Paris' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(page.locator('.sp-server-panel')).toBeHidden();
  await expect(page.getByRole('button', { name: 'Play', exact: true })).toBeFocused();
});


test('scene previews seek to their timestamps and reset on source changes', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: /The simple one/ }).click();
  await expect(page.locator('.sp-scene')).toHaveCount(8);
  await page.waitForFunction(() => Number.isFinite(document.querySelector('video')!.duration));
  await page.getByRole('button', { name: 'Seek to 0:21', exact: true }).click();
  await expect.poll(() => page.locator('video').evaluate(v => v.currentTime)).toBeGreaterThanOrEqual(21);
  await page.getByRole('button', { name: /Blade Runner 2049/ }).click();
  await expect(page.locator('.sp-filmstrip')).toBeHidden();
});
