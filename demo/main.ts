import { SatoruPlayer, type Source } from '../src/player';
import './style.css';

const samples: Record<string, Source> = {
  movie: { src: 'https://cold-eu-par-2.gofile.io/download/direct/8c6585ca-ec63-4d76-bf28-b6e2b4bc2fc8/335984%20-%20Blade%20Runner%202049%20(2017).BDrip%201080p%20(Spanish-English%2BSubs).mkv?inline=true', title: 'Blade Runner 2049', metadata: ['2017', 'MKV', 'H.264 / AAC'] },
  mp4: { src: 'https://media.w3.org/2010/05/sintel/trailer.mp4', title: 'Sintel · Trailer', type: 'mp4', thumbnails: Array.from({ length: 8 }, (_, i) => ({ time: i * 7, src: `/previews/sintel-${String(i + 1).padStart(2, '0')}.jpg` })) },
  hls: { src: 'https://test-streams.mux.dev/x36xhzz/x36xhzz.m3u8', title: 'Big Buck Bunny · Adaptive stream', type: 'hls' },
  audio: { src: 'https://storage.googleapis.com/shaka-demo-assets/angel-one-hls/hls.m3u8', title: 'Angel One · Multi-language stream', type: 'hls' }
};

document.querySelector('#app')!.innerHTML = `
<header><a class="brand" href="/" aria-label="Satoru home"><span class="brand-mark">s.</span> satoru<span class="brand-sub">/ player</span></a><div class="header-right"><span class="version">v0.1.0</span><a href="https://github.com/satoru-tv/player" target="_blank" rel="noreferrer">GitHub ↗</a></div></header>
<main>
  <div class="eyebrow"><span></span> THE PLAYER LAB</div>
  <div class="intro"><div><h1>Every screen.<br><span>One player.</span></h1><p>A little player. A world of possibilities.<br>Drop in a source and make yourself at home.</p></div><div class="intro-note"><span>01 / PLAYGROUND</span><p>Built to adapt.<br>Only the controls your video needs.</p></div></div>
  <div class="workspace"><section class="stage"><div class="section-bar"><div><span class="live-dot"></span> Preview</div><div class="view-switch" role="group" aria-label="Preview size"><button data-view="wide" class="active" aria-pressed="true">Desktop</button><button data-view="phone" aria-pressed="false">Phone</button><button data-view="tv" aria-pressed="false">TV</button></div></div><div id="preview-frame"><div id="player"></div></div><div class="stage-footer"><span><span class="green">●</span> <span id="source-status">Ready when you are</span></span><span id="viewport-note">Responsive preview</span></div></section>
  <aside class="source-panel"><div class="panel-title"><span>Video source</span><span class="step">01</span></div><p class="panel-copy">Bring your own link, or try a sample.</p><form id="source-form"><label for="source-url">SOURCE URL</label><textarea id="source-url" rows="3" placeholder="https://example.com/video.m3u8" required></textarea><div class="field-row"><label for="source-type">FORMAT</label><select id="source-type"><option value="auto">Auto-detect</option><option value="hls">HLS (.m3u8)</option><option value="mp4">Direct file / MP4 / MKV</option></select></div><button class="load-button" type="submit">Load video <span>↗</span></button><p id="form-error" role="alert"></p></form><div class="divider"><span>OR EXPLORE</span></div><button class="sample" data-sample="movie"><span class="sample-icon">▷</span><span><strong>Blade Runner 2049</strong><small>MKV · Gofile direct link</small></span></button><button class="sample" data-sample="mp4"><span class="sample-icon">▷</span><span><strong>The simple one</strong><small>MP4 · Single source</small></span><span class="arrow">↗</span></button><button class="sample" data-sample="hls"><span class="sample-icon">≋</span><span><strong>Go with the flow</strong><small>HLS · Adaptive quality</small></span><span class="arrow">↗</span></button><button class="sample" data-sample="audio"><span class="sample-icon">♫</span><span><strong>A different language</strong><small>HLS · Multiple audio tracks</small></span><span class="arrow">↗</span></button><p class="source-hint">MKV playback depends on browser and codec support. Links must allow browser playback; streams and subtitle files also need CORS access.</p></aside></div>
  <section class="details"><div class="detail"><span class="detail-number">01</span><h2>Less, until you need more.</h2><p>One track? Just press play. More languages or qualities? Their controls appear automatically.</p></div><div class="detail"><span class="detail-number">02</span><h2>Small by design.</h2><p>Direct files use native playback. The HLS engine loads only when an HLS source needs it.</p></div><div class="detail"><span class="detail-number">03</span><h2>Make yourself comfortable.</h2><p><kbd>Space</kbd> play / pause <span class="shortcut-gap"><kbd>←</kbd> <kbd>→</kbd> seek 10s</span><br><kbd>F</kbd> fullscreen <span class="shortcut-gap"><kbd>M</kbd> mute</span></p></div></section>
  <footer><span class="brand-mini">satoru / player</span><span>A private library. An open canvas.</span><span>WEB PLAYER · EARLY PREVIEW</span></footer>
</main>`;
const player = new SatoruPlayer(document.querySelector('#player')!, {
  servers: [{ label: 'Gofile · EU Paris', source: samples.movie }],
  onBack: () => { document.querySelector<HTMLButtonElement>('[data-view=wide]')!.click(); },
  onFavorite: favorite => { localStorage.setItem('satoru-watchlist', String(favorite)); },
  onError: () => { document.querySelector('#source-status')!.textContent = 'Source needs attention'; } });
const urlInput = document.querySelector<HTMLTextAreaElement>('#source-url')!;
const format = document.querySelector<HTMLSelectElement>('#source-type')!;
async function load(source: Source) {
  document.querySelector('#form-error')!.textContent = '';
  document.querySelector('#source-status')!.textContent = source.title || 'Custom source';
  await player.load(source);
}
document.querySelector('#source-form')!.addEventListener('submit', e => {
  e.preventDefault();
  try { const url = new URL(urlInput.value.trim()); if (!['http:', 'https:'].includes(url.protocol)) throw new Error(); }
  catch { document.querySelector('#form-error')!.textContent = 'Please enter a complete HTTP or HTTPS URL.'; return; }
  void load({ src: urlInput.value.trim(), title: 'Your video', type: format.value === 'auto' ? undefined : format.value as 'hls' | 'mp4' });
});
document.querySelectorAll<HTMLButtonElement>('[data-sample]').forEach(button => button.addEventListener('click', () => {
  const source = samples[button.dataset.sample!]; urlInput.value = source.src; format.value = source.type || 'auto'; void load(source);
}));
document.querySelectorAll<HTMLButtonElement>('[data-view]').forEach(button => button.addEventListener('click', () => {
  document.querySelectorAll('[data-view]').forEach(el => { el.classList.remove('active'); el.setAttribute('aria-pressed', 'false'); });
  button.classList.add('active'); button.setAttribute('aria-pressed', 'true');
  document.querySelector('#preview-frame')!.className = button.dataset.view!;
  document.body.classList.toggle('tv-preview', button.dataset.view === 'tv');
  player.setTVMode(button.dataset.view === 'tv');
  if (button.dataset.view === 'tv') document.querySelector<HTMLElement>('.sp-play')!.focus();
  document.querySelector('#viewport-note')!.textContent = button.dataset.view === 'tv' ? 'Remote: arrows to navigate · OK to select · Back to close' : button.dataset.view === 'phone' ? 'Phone width · Web preview' : 'Responsive preview';
}));
if (matchMedia('(min-width: 900px)').matches) document.querySelector<HTMLButtonElement>('[data-view=tv]')!.click();
urlInput.value = samples.movie.src;
void load(samples.movie);
window.addEventListener('pagehide', () => player.destroy());
