import './player.css';
import type Hls from 'hls.js';

export interface Subtitle { src: string; label: string; language: string; default?: boolean }
export interface Source { src: string; type?: 'hls' | 'mp4'; title?: string; metadata?: string[]; poster?: string; subtitles?: Subtitle[] }
export interface PlayerOptions { source?: Source; autoplay?: boolean; onBack?: () => void; onError?: (message: string) => void }
interface NativeAudioTrack { id: string; label: string; language: string; enabled: boolean }
interface NativeAudioTracks extends EventTarget { length: number; [index: number]: NativeAudioTrack }

const time = (seconds: number) => Number.isFinite(seconds) ? `${Math.floor(seconds / 60)}:${Math.floor(seconds % 60).toString().padStart(2, '0')}` : 'LIVE';

const icon = (name: string) => {
  const paths: Record<string, string> = {
    play: '<path d="m9 5 11 7-11 7Z" fill="currentColor" stroke="none"/>',
    pause: '<path d="M8 5v14M16 5v14" stroke-width="4"/>',
    volume: '<path d="M11 5 6 9H3v6h3l5 4V5ZM15 8a6 6 0 0 1 0 8M18 5a10 10 0 0 1 0 14"/>',
    mute: '<path d="M11 5 6 9H3v6h3l5 4V5ZM16 9l6 6m0-6-6 6"/>',
    settings: '<path d="m9 3-1 3-3 1-2 3 2 2-1 3 2 3h3l2 3h3l1-3 3-1 2-3-2-2 1-3-2-3h-3l-2-3Z"/><circle cx="12" cy="12" r="3"/>',
    fullscreen: '<path d="M8 3H3v5m13-5h5v5M3 16v5h5m13-5v5h-5"/>',
    back: '<path d="m12 4-8 8 8 8M4 12h17"/>',
  };
  return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths[name]}</svg>`;
};

/** Framework-independent player. Call destroy() before removing its host. */
export class SatoruPlayer {
  readonly video: HTMLVideoElement;
  private root: HTMLDivElement;
  private hls?: Hls;
  private options: PlayerOptions;
  private abort = new AbortController();
  private generation = 0;
  private destroyed = false;
  private observer: ResizeObserver;
  private nativeAudio?: NativeAudioTracks;
  private audioChanged = () => this.syncAudio();
  private subtitleChanged = () => this.syncSubtitles();
  private el<T extends HTMLElement>(selector: string) { return this.root.querySelector<T>(selector)!; }

  constructor(host: HTMLElement, options: PlayerOptions = {}) {
    this.options = options;
    this.root = document.createElement('div');
    this.root.className = 'satoru-player';
    this.root.tabIndex = 0;
    this.root.setAttribute('role', 'region');
    this.root.setAttribute('aria-label', 'Video player');
    this.root.innerHTML = `
      <video playsinline preload="metadata"></video>
      <div class="sp-empty"><span class="sp-orbit">${icon('play')}</span><strong>Your next frame starts here.</strong><span>Load a video to start watching</span></div>
      <div class="sp-top">
        <button class="sp-back sp-circle" aria-label="Go back" ${options.onBack ? '' : 'hidden'}>${icon('back')}</button>
        <div class="sp-heading"><span class="sp-title"></span><div class="sp-metadata"></div></div>
        <div class="sp-tools">
          <div class="sp-volume-group"><button class="sp-mute sp-circle" aria-label="Mute" title="Mute (M)">${icon('volume')}</button><input class="sp-volume" aria-label="Volume" type="range" min="0" max="1" step="0.05" value="1"></div>
          <label class="sp-audio-wrap" hidden>Audio <select class="sp-audio" aria-label="Audio track"></select></label>
          <label class="sp-subtitle-wrap" hidden>CC <select class="sp-subtitles" aria-label="Subtitles"></select></label>
          <button class="sp-settings sp-circle" aria-label="Settings" aria-expanded="false" title="Settings">${icon('settings')}</button>
          <button class="sp-fullscreen sp-circle" aria-label="Enter fullscreen" title="Fullscreen (F)">${icon('fullscreen')}</button>
        </div>
      </div>
      <div class="sp-settings-panel" hidden>
        <span class="sp-panel-title">Playback settings</span>
        <label class="sp-quality-wrap" hidden>Quality <select class="sp-quality" aria-label="Quality"></select></label>
        <label>Speed <select class="sp-speed" aria-label="Playback speed"><option value="0.5">0.5×</option><option value="1" selected>1×</option><option value="1.25">1.25×</option><option value="1.5">1.5×</option><option value="2">2×</option></select></label>
      </div>
      <div class="sp-message" role="status" aria-live="polite"></div>
      <div class="sp-controls">
        <div class="sp-row">
          <button class="sp-play sp-circle" aria-label="Play" title="Play / pause (Space)">${icon('play')}</button>
          <span class="sp-current">0:00</span>
          <input class="sp-seek" aria-label="Seek" type="range" min="0" max="100" value="0" step="0.1" disabled>
          <span class="sp-duration">0:00</span>
        </div>
      </div>`;
    host.append(this.root);
    this.video = this.el('video');
    const listen = (target: EventTarget, event: string, fn: EventListener) => target.addEventListener(event, fn, { signal: this.abort.signal });
    listen(this.el('.sp-back'), 'click', () => this.options.onBack?.());
    listen(this.el('.sp-settings'), 'click', () => {
      const panel = this.el('.sp-settings-panel'); panel.hidden = !panel.hidden;
      this.el('.sp-settings').setAttribute('aria-expanded', String(!panel.hidden));
    });
    listen(this.el('.sp-play'), 'click', () => void this.toggle());
    listen(this.video, 'click', () => void this.toggle());
    listen(this.el('.sp-mute'), 'click', () => { this.video.muted = !this.video.muted; });
    listen(this.el('.sp-volume'), 'input', e => { this.video.volume = Number((e.target as HTMLInputElement).value); this.video.muted = false; });
    listen(this.el('.sp-seek'), 'input', e => { if (Number.isFinite(this.video.duration)) this.video.currentTime = Number((e.target as HTMLInputElement).value) / 100 * this.video.duration; });
    listen(this.el('.sp-speed'), 'change', e => { this.video.playbackRate = Number((e.target as HTMLSelectElement).value); });
    listen(this.el('.sp-fullscreen'), 'click', () => void this.fullscreen());
    listen(this.el('.sp-quality'), 'change', e => { if (this.hls) this.hls.currentLevel = Number((e.target as HTMLSelectElement).value); });
    listen(this.el('.sp-audio'), 'change', e => {
      const index = Number((e.target as HTMLSelectElement).value);
      if (this.hls) this.hls.audioTrack = index;
      else if (this.nativeAudio) Array.from({ length: this.nativeAudio.length }, (_, i) => { this.nativeAudio![i].enabled = i === index; });
    });
    listen(this.el('.sp-subtitles'), 'change', e => {
      const value = (e.target as HTMLSelectElement).value;
      if (this.hls) { this.hls.subtitleTrack = Number(value); this.hls.subtitleDisplay = value !== '-1'; }
      else Array.from(this.video.textTracks).forEach((track, i) => { track.mode = String(i) === value ? 'showing' : 'disabled'; });
    });
    for (const event of ['timeupdate', 'durationchange', 'play', 'pause', 'ended', 'volumechange', 'loadedmetadata']) listen(this.video, event, () => this.render());
    listen(this.video, 'waiting', () => this.message('Buffering…'));
    listen(this.video, 'playing', () => this.message(''));
    listen(this.video, 'canplay', () => this.message(''));
    listen(this.video, 'error', () => { if (!this.hls && this.video.error) this.fail(`Unable to play this source (${this.video.error.code}). Check the URL, codec, and server access.`); });
    listen(this.root, 'keydown', e => this.key(e as KeyboardEvent));
    listen(this.video.textTracks, 'addtrack', this.subtitleChanged);
    listen(this.video.textTracks, 'removetrack', this.subtitleChanged);
    listen(this.video.textTracks, 'change', this.subtitleChanged);
    this.nativeAudio = (this.video as HTMLVideoElement & { audioTracks?: NativeAudioTracks }).audioTracks;
    if (this.nativeAudio) for (const event of ['addtrack', 'removetrack', 'change']) listen(this.nativeAudio, event, this.audioChanged);
    this.observer = new ResizeObserver(([entry]) => this.root.classList.toggle('sp-compact', entry.contentRect.width < 600));
    this.observer.observe(this.root);
    if (options.source) void this.load(options.source);
  }

  async load(source: Source): Promise<void> {
    if (this.destroyed) return;
    const generation = ++this.generation;
    this.hls?.destroy(); this.hls = undefined;
    this.video.pause();
    this.video.removeAttribute('src'); this.video.replaceChildren(); this.video.load();
    this.video.playbackRate = 1; this.el<HTMLSelectElement>('.sp-speed').value = '1';
    for (const name of ['audio', 'quality', 'subtitle']) this.el(`.sp-${name}-wrap`).hidden = true;
    this.root.classList.remove('sp-loaded');
    this.message('');
    let url: URL;
    try { url = new URL(source.src, location.href); if (!['https:', 'http:', 'blob:'].includes(url.protocol)) throw new Error(); }
    catch { this.fail('Enter a valid HTTP(S) video URL.'); return; }
    const isHls = source.type === 'hls' || (source.type !== 'mp4' && /\.m3u8$/i.test(url.pathname));
    this.el('.sp-title').textContent = source.title || 'Untitled video';
    this.el('.sp-metadata').replaceChildren(...(source.metadata || []).map(text => { const span = document.createElement('span'); span.textContent = text; return span; }));
    this.el('.sp-settings-panel').hidden = true; this.el('.sp-settings').setAttribute('aria-expanded', 'false');
    this.video.poster = source.poster || '';
    if (!isHls && source.subtitles?.length) this.video.crossOrigin = 'anonymous';
    else this.video.removeAttribute('crossorigin');
    this.root.classList.add('sp-loaded');
    this.message('Loading video…');
    try {
      if (isHls) {
        const { default: Engine } = await import('hls.js');
        if (generation !== this.generation || this.destroyed) return;
        if (Engine.isSupported()) {
          const hls = new Engine({ enableWorker: true }); this.hls = hls;
          hls.on(Engine.Events.MANIFEST_PARSED, () => { this.syncQuality(); this.syncAudio(); this.syncSubtitles(); if (this.options.autoplay) void this.play(); });
          hls.on(Engine.Events.AUDIO_TRACKS_UPDATED, this.audioChanged);
          hls.on(Engine.Events.AUDIO_TRACK_SWITCHED, this.audioChanged);
          hls.on(Engine.Events.SUBTITLE_TRACKS_UPDATED, this.subtitleChanged);
          hls.on(Engine.Events.SUBTITLE_TRACK_SWITCH, this.subtitleChanged);
          hls.on(Engine.Events.ERROR, (_, data) => { if (data.fatal) this.fail(`Stream failed: ${data.details}. Check the source and CORS permissions.`); });
          hls.attachMedia(this.video); hls.loadSource(url.href);
        } else if (this.video.canPlayType('application/vnd.apple.mpegurl')) {
          this.video.src = url.href;
          if (this.options.autoplay) void this.play();
        } else { this.fail('HLS playback is not supported on this device.'); return; }
      } else {
        this.video.src = url.href;
        if (this.options.autoplay) void this.play();
      }
      // External WebVTT subtitles use the browser engine for direct files.
      if (!isHls) for (const subtitle of source.subtitles || []) {
        const track = document.createElement('track'); track.kind = 'subtitles'; track.src = subtitle.src;
        track.label = subtitle.label; track.srclang = subtitle.language; track.default = subtitle.default || false;
        this.video.append(track);
      }
      this.syncAudio(); this.syncSubtitles(); this.render();
    } catch { if (generation === this.generation) this.fail('Could not initialize playback. Check your connection and try again.'); }
  }
  async play() { try { await this.video.play(); } catch (error) { if ((error as DOMException).name !== 'AbortError') this.message('Press play to start. If playback fails, check the source format.'); } }
  pause() { this.video.pause(); }
  async toggle() { if (!this.video.currentSrc && !this.hls) return; if (this.video.paused) await this.play(); else this.pause(); }
  destroy() { this.destroyed = true; ++this.generation; this.abort.abort(); this.observer.disconnect(); this.hls?.destroy(); this.video.pause(); this.video.removeAttribute('src'); this.video.load(); this.root.remove(); }
  private message(message: string) { this.el('.sp-message').textContent = message; }
  private fail(message: string) { this.message(message); this.options.onError?.(message); }
  private select(selector: string, choices: { value: number; label: string }[], selected: number) {
    const select = this.el<HTMLSelectElement>(selector); select.replaceChildren(...choices.map(choice => new Option(choice.label, String(choice.value)))); select.value = String(selected);
  }
  private syncQuality() {
    const levels = this.hls?.levels || [];
    this.el('.sp-quality-wrap').hidden = levels.length < 2;
    this.select('.sp-quality', [{ value: -1, label: 'Auto' }, ...levels.map((level, i) => ({ value: i, label: level.height ? `${level.height}p` : `${Math.round(level.bitrate / 1000)} kbps` }))], this.hls?.autoLevelEnabled ? -1 : this.hls?.currentLevel ?? -1);
  }
  private syncAudio() {
    const tracks = this.hls ? this.hls.audioTracks : this.nativeAudio ? Array.from({ length: this.nativeAudio.length }, (_, i) => this.nativeAudio![i]) : [];
    this.el('.sp-audio-wrap').hidden = tracks.length < 2;
    const choices = tracks.map((track, i) => ({ value: i, label: ('name' in track ? track.name : track.label) || ('language' in track ? track.language : track.lang) || `Audio ${i + 1}` }));
    this.select('.sp-audio', choices, this.hls?.audioTrack ?? (this.nativeAudio ? Array.from({ length: this.nativeAudio.length }, (_, i) => this.nativeAudio![i]).findIndex(t => t.enabled) : 0));
  }
  private syncSubtitles() {
    const tracks = this.hls ? this.hls.subtitleTracks : Array.from(this.video.textTracks);
    this.el('.sp-subtitle-wrap').hidden = tracks.length === 0;
    const choices = tracks.map((track, i) => ({ value: i, label: ('name' in track ? track.name : track.label) || ('language' in track ? track.language : track.lang) || `Subtitle ${i + 1}` }));
    const selected = this.hls ? this.hls.subtitleTrack : Array.from(this.video.textTracks).findIndex(t => t.mode === 'showing');
    this.select('.sp-subtitles', [{ value: -1, label: 'Off' }, ...choices], selected);
  }
  private render() {
    const v = this.video;
    this.el('.sp-play').innerHTML = icon(v.paused ? 'play' : 'pause'); this.el('.sp-play').setAttribute('aria-label', v.paused ? 'Play' : 'Pause');
    this.el('.sp-current').textContent = time(v.currentTime);
    this.el('.sp-duration').textContent = time(v.duration || 0);
    const seek = this.el<HTMLInputElement>('.sp-seek'); seek.disabled = !Number.isFinite(v.duration) || !v.duration; seek.value = seek.disabled ? '0' : String(v.currentTime / v.duration * 100);
    seek.style.setProperty('--sp-progress', `${seek.value}%`);
    this.el<HTMLInputElement>('.sp-volume').value = String(v.muted ? 0 : v.volume);
    this.el('.sp-mute').innerHTML = icon(v.muted || v.volume === 0 ? 'mute' : 'volume'); this.el('.sp-mute').setAttribute('aria-label', v.muted ? 'Unmute' : 'Mute');
  }
  private async fullscreen() {
    try {
      if (document.fullscreenElement === this.root) await document.exitFullscreen();
      else if (this.root.requestFullscreen) await this.root.requestFullscreen();
      else (this.video as HTMLVideoElement & { webkitEnterFullscreen?: () => void }).webkitEnterFullscreen?.();
    } catch { this.message('Fullscreen is unavailable in this context.'); }
  }
  private key(event: KeyboardEvent) {
    if (event.key === 'Escape') { this.el('.sp-settings-panel').hidden = true; this.el('.sp-settings').setAttribute('aria-expanded', 'false'); }
    if ((event.target as HTMLElement).closest('input, select, button') || event.altKey || event.ctrlKey || event.metaKey) return;
    switch (event.key.toLowerCase()) {
      case ' ': case 'enter': event.preventDefault(); void this.toggle(); break;
      case 'arrowright': event.preventDefault(); if (Number.isFinite(this.video.duration)) this.video.currentTime = Math.min(this.video.duration, this.video.currentTime + 10); break;
      case 'arrowleft': event.preventDefault(); this.video.currentTime = Math.max(0, this.video.currentTime - 10); break;
      case 'arrowup': event.preventDefault(); this.video.volume = Math.min(1, this.video.volume + .1); break;
      case 'arrowdown': event.preventDefault(); this.video.volume = Math.max(0, this.video.volume - .1); break;
      case 'm': this.video.muted = !this.video.muted; break;
      case 'f': void this.fullscreen(); break;
    }
  }
}
