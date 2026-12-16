import './player.css';
import type Hls from 'hls.js';
import { AutomaticPreviews, HlsPreviewReader, FilePreviewReader, discoverHlsImages } from './previews';
import type { MoviElement } from 'movi-player/element';
import { parseConfig, type PlayerConfig } from './config';
import { parseThumbnailVtt, normalizeSubtitleVtt } from './vtt';
export { parseConfig } from './config';
export type { PlayerConfig } from './config';

export interface Subtitle { src: string; label: string; language: string; default?: boolean }
export interface Thumbnail { time: number; end?: number; src: string; xywh?: [number, number, number, number] }
export interface Source { startTime?: number; src: string; type?: 'auto' | 'hls' | 'mp4' | 'mkv'; title?: string; metadata?: string[]; poster?: string; titleLogo?: string; thumbnails?: Thumbnail[]; thumbnailVtt?: string; subtitles?: Subtitle[] }
export interface PlayerOptions { source?: Source; wasmUrl?: string; onTracks?: (tracks: { audio: number; subtitles: number }) => void; tv?: boolean; onPreviousEpisode?: () => void; onNextEpisode?: () => void; servers?: { label: string; source: Source }[]; onFavorite?: (favorite: boolean) => void; autoplay?: boolean; onBack?: () => void; onError?: (message: string) => void }
interface NativeAudioTrack { id: string; label: string; language: string; enabled: boolean }
interface NativeAudioTracks extends EventTarget { length: number; [index: number]: NativeAudioTrack }

const time = (seconds: number) => !Number.isFinite(seconds) ? 'LIVE' : seconds >= 3600 ? `${Math.floor(seconds / 3600)}:${Math.floor(seconds / 60 % 60).toString().padStart(2, '0')}:${Math.floor(seconds % 60).toString().padStart(2, '0')}` : `${Math.floor(seconds / 60)}:${Math.floor(seconds % 60).toString().padStart(2, '0')}`;

const languageName = (value?: string) => { if (!value) return ''; try { return new Intl.DisplayNames(['es'], { type: 'language' }).of(({ spa: 'es', eng: 'en', fra: 'fr', deu: 'de', por: 'pt', jpn: 'ja' } as Record<string, string>)[value] || value) || value; } catch { return value; } };

const trackLanguage = (track: object) => {
  const t = track as { language?: string; lang?: string; name?: string; label?: string };
  const code = t.language || t.lang;
  let name = code && !['und', 'unknown'].includes(code.toLowerCase()) ? languageName(code) : '';
  if (!name) {
    const label = t.name || t.label || '';
    const known = label.match(/español|spanish|castellano|inglés|english|français|french|japanese|japonés|portugu[eê]s|german|alemán/i)?.[0].toLowerCase();
    const codes: Record<string, string> = { español:'es', spanish:'es', castellano:'es', inglés:'en', english:'en', français:'fr', french:'fr', japanese:'ja', japonés:'ja', portugues:'pt', português:'pt', german:'de', alemán:'de' };
    name = known ? languageName(codes[known] || known) : 'Idioma no identificado';
  }
  return name.charAt(0).toLocaleUpperCase('es') + name.slice(1);
};

const limitedSubtitle = (track: { forced?: boolean; name?: string; label?: string; kind?: string }) => !!track.forced || /forc|mínim|minim|signs|songs|foreign/i.test(track.name || track.label || '') || track.kind === 'forced';

const icon = (name: string) => {
  const paths: Record<string, string> = {
    aspect: '<rect x="2" y="5" width="20" height="14" rx="2"/><path d="m8 9-3 3 3 3m8-6 3 3-3 3"/>',
    subtitles: '<path d="M3 4h18v13H9l-5 4v-4H3Z M7 8h10M7 12h7"/>',
    quality: '<rect x="2" y="5" width="20" height="14" rx="2"/><path d="M6 9v6m4-6v6m-4-3h4m4-3v6h2a3 3 0 0 0 0-6Z"/>',
    previous: '<path d="M6 5v14m13-14L8 12l11 7Z"/>',
    next: '<path d="M18 5v14M5 5l11 7-11 7Z"/>',
    plus: '<path d="M12 3v18M3 12h18"/>',
    heart: '<path d="M12 21 3 12C-2 4 8 0 12 7c4-7 14-3 9 5Z"/>',
    server: '<rect x="3" y="4" width="18" height="7" rx="2"/><rect x="3" y="14" width="18" height="7" rx="2"/><path d="M7 7h.01M7 17h.01"/>',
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
  private media!: HTMLVideoElement | MoviElement;
  get video() { return this.media; }
  private mediaAbort = new AbortController();
  private config?: ReturnType<typeof parseConfig>;
  private episodeIndex = 0;
  private root: HTMLDivElement;
  private hls?: Hls;
  private options: PlayerOptions;
  private thumbnails: Thumbnail[] = [];
  private subtitleUrls: string[] = [];
  private abort = new AbortController();
  private generation = 0;
  private destroyed = false;
  private observer: ResizeObserver;
  private nativeAudio?: NativeAudioTracks;
  private hideTimer?: number;
  private controlsHidden = false;
  private keyboardNavigation = false;
  private pointerType = 'mouse';
  private surfaceWasHidden = false;
  private draggingControl = false;
  private hoveringControl = false;
  private lastPaused?: boolean;
  private automatic?: AutomaticPreviews;
  private previewReader?: HlsPreviewReader;
  private source?: Source;
  private filePreviewReader?: FilePreviewReader;
  private autoThumbnails = true;
  private visibleInViewport = true;
  private viewportObserver: IntersectionObserver;
  private previewWindowKey = '';
  private previewAnchor?: number;
  private explicitPreviews = false;
  private previewMetadataPending = false;
  private previewRangeSupported = true;
  private highlightedTime?: number;
  private previewPointerX?: number;
  private previewOnBar = false;
  private previewExitTimer?: number;
  private previewAnimation?: number;
  private pendingTouchSeek?: number;
  private touchPreviewTimer?: number;
  private aspect: 'fit' | 'fill' | 'stretch' | 'zoom' = 'fit';
  private audioChanged = () => this.syncAudio();
  private subtitleChanged = () => this.syncSubtitles();
  private el<T extends HTMLElement>(selector: string) { return this.root.querySelector<T>(selector)!; }

  constructor(host: HTMLElement, options: PlayerOptions = {}) {
    this.options = options;
    this.root = document.createElement('div');
    this.root.className = 'satoru-player';
    this.root.dataset.interaction = matchMedia('(hover: hover) and (pointer: fine)').matches ? 'pointer' : 'touch';
    this.root.tabIndex = 0;
    this.root.setAttribute('role', 'region');
    this.root.setAttribute('aria-label', 'Video player');
    this.root.innerHTML = `
      <video playsinline preload="metadata"></video>
      <img class="sp-poster" alt="" hidden>
      <div class="sp-surface" aria-hidden="true"></div>
      <div class="sp-empty"><span class="sp-orbit">${icon('play')}</span><strong>Your next frame starts here.</strong><span>Load a video to start watching</span></div>
      <div class="sp-top">
        <button class="sp-back sp-circle" aria-label="Go back" ${options.onBack ? '' : 'hidden'}>${icon('back')}</button>
        <div class="sp-heading"><img class="sp-title-logo" alt="" hidden><span class="sp-title"></span><div class="sp-metadata"></div></div>
        <div class="sp-tools">
          <button class="sp-favorite sp-circle" aria-label="Add to watchlist" aria-pressed="false" ${options.onFavorite ? '' : 'hidden'}>${icon('plus')}</button>
          <button class="sp-servers sp-circle" aria-label="Servers" aria-expanded="false" ${options.servers?.length ? '' : 'hidden'}>${icon('server')}</button>
          <button class="sp-aspect sp-circle" aria-label="Aspect ratio" aria-expanded="false" title="Ajuste de imagen">${icon('aspect')}</button>
          <button class="sp-settings sp-circle" aria-label="Settings" aria-expanded="false" title="Playback settings">${icon('settings')}</button>
        </div>
      </div>
      <div class="sp-center">

        <button class="sp-play" aria-label="Play" title="Play / pause (Space)">${icon('play')}</button>

      </div>
      <div class="sp-language-panel" hidden><strong>Idioma y subtítulos</strong>
        <div class="sp-audio-wrap" hidden>Audio<select class="sp-audio" aria-label="Audio track" hidden></select><div class="sp-audio-list sp-options"></div></div>
        <div class="sp-subtitle-wrap" hidden>Subtítulos<select class="sp-subtitles" aria-label="Subtitles" hidden></select><div class="sp-subtitles-list sp-options"></div></div>
      </div>
      <div class="sp-server-panel" hidden><strong>Servidores</strong><p>Selecciona una fuente</p><div class="sp-server-list"></div></div>
      <div class="sp-quality-panel" hidden><strong>Calidad</strong><select class="sp-quality" aria-label="Quality selection" hidden></select><div class="sp-quality-list sp-options"></div></div>
      <div class="sp-aspect-panel" hidden><strong>Ajuste de imagen</strong><div class="sp-options" role="radiogroup" aria-label="Ajuste de imagen">
        <button type="button" role="radio" data-aspect="fit" aria-checked="true">Fit · imagen completa</button>
        <button type="button" role="radio" data-aspect="fill" aria-checked="false">Fill · llenar y recortar</button>
        <button type="button" role="radio" data-aspect="stretch" aria-checked="false">Stretch · estirar</button>
        <button type="button" role="radio" data-aspect="zoom" aria-checked="false">Zoom · acercar</button>
      </div></div>
      <div class="sp-settings-panel" hidden>
        <span class="sp-panel-title">Ajustes de reproducción</span>
        <label>Velocidad <select class="sp-speed" aria-label="Playback speed"><option value="0.5">0.5×</option><option value="1" selected>1×</option><option value="1.25">1.25×</option><option value="1.5">1.5×</option><option value="2">2×</option></select></label>
      </div>
      <div class="sp-spinner" role="status" aria-label="Cargando video" hidden></div>
      <div class="sp-message" role="status" aria-live="polite"></div>
      <div class="sp-controls">
      <div class="sp-episode-row">
        <button class="sp-previous sp-pill" aria-label="Previous episode" ${options.onPreviousEpisode ? '' : 'hidden'}>${icon('previous')}<span>Episodio anterior</span></button>
        <button class="sp-next sp-pill" aria-label="Next episode" ${options.onNextEpisode ? '' : 'hidden'}><span>Siguiente episodio</span>${icon('next')}</button>
      </div>

        <div class="sp-filmstrip" aria-label="Scene previews" hidden></div>
        <div class="sp-row">
          <span class="sp-current">0:00</span>
          <div class="sp-seek" role="progressbar" aria-label="Playback progress" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0"></div>
          <span class="sp-duration">0:00</span>
        </div>
        <div class="sp-bottom">
          <button class="sp-language sp-pill" aria-label="Language and subtitles" aria-expanded="false" hidden>${icon('subtitles')}<span>Idioma y subtítulos</span></button>
          <button class="sp-quality-button sp-quality-wrap sp-pill" aria-label="Quality" aria-expanded="false" hidden>${icon('quality')}<span>Calidad</span></button>
          <div class="sp-bottom-end">
            <button class="sp-mute sp-circle" aria-label="Mute" title="Mute (M)">${icon('volume')}</button>
            <input class="sp-volume" aria-label="Volume" type="range" min="0" max="1" step="0.05" value="1">
            <button class="sp-fullscreen sp-circle" aria-label="Enter fullscreen" title="Fullscreen (F)">${icon('fullscreen')}</button>
          </div>
        </div>
      </div>`;
    host.append(this.root);
    this.media = this.el<HTMLVideoElement>('video');
    const listen = (target: EventTarget, event: string, fn: EventListener) => target.addEventListener(event, fn, { signal: this.abort.signal });
    this.setTVMode(!!options.tv);
    for (const server of options.servers || []) {
      const button = document.createElement('button'); button.textContent = server.label + ('metadata' in server && Array.isArray(server.metadata) && server.metadata.length ? ` · ${server.metadata.join(' · ')}` : '');
      button.addEventListener('click', () => { void this.load(server.source); this.closePanels(); this.focusPrimary(); }, { signal: this.abort.signal });
      this.el('.sp-server-list').append(button);
    }
    listen(this.el('.sp-servers'), 'click', () => {
      const panel = this.el('.sp-server-panel'); const open = panel.hidden; this.closePanels(); panel.hidden = !open;
      this.el('.sp-servers').setAttribute('aria-expanded', String(open));
      if (open) panel.querySelector<HTMLElement>('button')?.focus();
    });
    listen(this.el('.sp-favorite'), 'click', () => { const button = this.el('.sp-favorite'); const favorite = button.getAttribute('aria-pressed') !== 'true'; button.setAttribute('aria-pressed', String(favorite)); button.setAttribute('aria-label', favorite ? 'Remove from watchlist' : 'Add to watchlist'); this.options.onFavorite?.(favorite); });
    listen(this.el('.sp-previous'), 'click', () => this.options.onPreviousEpisode?.());
    listen(this.el('.sp-next'), 'click', () => this.options.onNextEpisode?.());
    listen(this.el('.sp-back'), 'click', () => this.options.onBack?.());
    listen(this.el('.sp-aspect'), 'click', () => { const panel = this.el('.sp-aspect-panel'), open = panel.hidden; this.closePanels(); panel.hidden = !open; this.el('.sp-aspect').setAttribute('aria-expanded', String(open)); if (open) panel.querySelector<HTMLElement>('[aria-checked=true]')?.focus(); });
    this.root.querySelectorAll<HTMLElement>('[data-aspect]').forEach(button => listen(button, 'click', () => this.setAspect(button.dataset.aspect as typeof this.aspect)));
    listen(this.el('.sp-settings'), 'click', () => {
      const panel = this.el('.sp-settings-panel'); const open = panel.hidden; this.closePanels(); panel.hidden = !open;
      this.el('.sp-settings').setAttribute('aria-expanded', String(!panel.hidden));
    });
    listen(this.el('.sp-quality-button'), 'click', () => { const panel = this.el('.sp-quality-panel'), open = panel.hidden; this.closePanels(); panel.hidden = !open; this.el('.sp-quality-button').setAttribute('aria-expanded', String(open)); if (open) panel.querySelector<HTMLElement>('button')?.focus(); });
    listen(this.el('.sp-language'), 'click', () => {
      const panel = this.el('.sp-language-panel'), open = panel.hidden; this.closePanels(); panel.hidden = !open;
      this.el('.sp-language').setAttribute('aria-expanded', String(open));
      if (open) panel.querySelector<HTMLElement>('button')?.focus();
    });
    listen(this.el('.sp-play'), 'click', () => { this.showControls(); if (!this.keyboardNavigation) this.root.focus({ preventScroll: true }); void this.toggle(); });
    listen(this.el('.sp-surface'), 'click', () => {
      if (this.pointerType === 'touch' && this.surfaceWasHidden) { this.showControls(); return; }
      this.showControls(); this.root.focus({ preventScroll: true }); void this.toggle();
    });
    listen(this.el('.sp-mute'), 'click', () => { this.video.muted = !this.video.muted; });
    listen(this.el('.sp-volume'), 'input', e => { this.video.volume = Number((e.target as HTMLInputElement).value); this.video.muted = false; });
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
      else if (this.media.tagName === 'MOVI-PLAYER') {
        const movi = this.media as MoviElement; const tracks = movi.player?.getSubtitleTracks() || [];
        const index = Number(value);
        if (index < 0) { void movi.selectSubtitleLang(null); void movi.player?.selectSubtitleTrack(null); }
        else if (index < tracks.length) { void movi.selectSubtitleLang(null); void movi.player?.selectSubtitleTrack(tracks[index].id); }
        else { void movi.player?.selectSubtitleTrack(null); void movi.selectSubtitleLang(movi.getSubtitleLangs()[index - tracks.length]?.lang || null); }
      } else Array.from(this.video.textTracks || []).forEach((track, i) => { track.mode = String(i) === value ? 'showing' : 'disabled'; });
    });
    this.root.addEventListener('click', event => {
      const target = event.target as Element;
      if (this.hasOpenPanel() && !target.closest('.sp-language-panel, .sp-quality-panel, .sp-server-panel, .sp-settings-panel, .sp-aspect-panel') && !target.closest('.sp-language, .sp-quality-button, .sp-servers, .sp-settings, .sp-aspect')) {
        event.preventDefault(); event.stopImmediatePropagation();
        this.closePanels(); this.root.focus({ preventScroll: true }); this.showControls();
      }
    }, { capture: true, signal: this.abort.signal });
    listen(this.root, 'click', () => this.showControls());
    listen(this.root, 'pointerenter', event => { if ((event as PointerEvent).pointerType !== 'touch') { this.root.dataset.interaction = 'pointer'; this.showControls(); } });
    listen(this.root, 'pointermove', event => {
      this.keyboardNavigation = false;
      this.root.dataset.interaction = (event as PointerEvent).pointerType === 'touch' ? 'touch' : 'pointer';
      const target = event.target as Element;
      this.hoveringControl = (event as PointerEvent).pointerType !== 'touch' && !!target.closest('.sp-controls button, .sp-controls input, .sp-top button');
      this.showControls();
    });
    listen(this.root, 'pointerleave', event => { this.releasePointerPreview(); this.hoveringControl = false; if ((event as PointerEvent).pointerType !== 'touch') this.hideControls(); });
    listen(this.root, 'pointerdown', event => {
      this.keyboardNavigation = false; this.pointerType = (event as PointerEvent).pointerType;
      this.root.dataset.interaction = this.pointerType === 'touch' ? 'touch' : 'pointer';
      this.surfaceWasHidden = this.controlsHidden;
      this.draggingControl = !!(event.target as Element).closest('input[type=range]');
      this.showControls();
    });
    for (const event of ['pointerup', 'pointercancel']) listen(window, event, () => {
      if (this.pendingTouchSeek !== undefined) {
        if (event === 'pointerup' && Number.isFinite(this.video.duration)) this.video.currentTime = this.pendingTouchSeek;
        this.pendingTouchSeek = undefined; this.previewAnchor = undefined;
        this.touchPreviewTimer = window.setTimeout(() => { this.highlightedTime = undefined; this.syncPreviewHighlight(); }, 650);
      }
      this.draggingControl = false; this.scheduleHide();
    });
    listen(this.root, 'focusin', () => { if (this.keyboardNavigation) this.showControls(); });
    listen(this.root, 'focusout', () => queueMicrotask(() => {
      if (!this.root.contains(document.activeElement)) { this.keyboardNavigation = false; this.scheduleHide(); }
    }));
    listen(this.root, 'keydown', e => this.key(e as KeyboardEvent));
    this.bindMedia();
    this.observer = new ResizeObserver(([entry]) => { this.root.classList.toggle('sp-compact', entry.contentRect.width < 600); this.refreshAutomatic(); });
    this.observer.observe(this.root);
    this.viewportObserver = new IntersectionObserver(([entry]) => { this.visibleInViewport = entry.isIntersecting; this.refreshAutomatic(); });
    this.viewportObserver.observe(this.root);
    listen(document, 'visibilitychange', () => this.refreshAutomatic());
    listen(this.el('.sp-seek'), 'click', event => {
      event.stopPropagation();
      const rect = this.el('.sp-seek').getBoundingClientRect();
      if (rect.width) void this.seekAndPlay(((event as MouseEvent).clientX - rect.left) / rect.width * this.video.duration);
    });
    listen(this.el('.sp-seek'), 'pointermove', event => {
      const pointer = event as PointerEvent;
      if (pointer.pointerType === 'touch') return;
      const rect = this.el('.sp-seek').getBoundingClientRect();
      const target = Math.max(0, Math.min(1, (pointer.clientX - rect.left) / rect.width)) * this.video.duration;
      if (!Number.isFinite(target)) return;
      this.keepPointerPreview(); this.previewOnBar = true; this.previewPointerX = pointer.clientX;
      this.previewAnchor = target; this.highlightedTime = target;
      if (this.previewAnimation === undefined) this.previewAnimation = requestAnimationFrame(() => {
        this.previewAnimation = undefined; this.syncPreviewHighlight(); this.refreshAutomatic();
      });
    });
    listen(this.el('.sp-seek'), 'pointerleave', () => { this.flushPointerPreview(); this.previewOnBar = false; this.schedulePreviewExit(); });
    listen(this.el('.sp-filmstrip'), 'pointerenter', event => {
      if ((event as PointerEvent).pointerType !== 'touch') { this.previewOnBar = false; this.keepPointerPreview(); }
    });
    listen(this.el('.sp-filmstrip'), 'pointerleave', () => this.schedulePreviewExit());
    listen(this.root, 'pointermove', event => {
      if (this.previewPointerX === undefined) return;
      const pointer = event as PointerEvent, strip = this.el('.sp-filmstrip').getBoundingClientRect(), bar = this.el('.sp-seek').getBoundingClientRect();
      // Treat the gap as part of the preview area so moving upward does not
      // replace the requested time window with the playing window mid-flight.
      if (pointer.clientX >= Math.min(strip.left, bar.left) && pointer.clientX <= Math.max(strip.right, bar.right) && pointer.clientY >= strip.top && pointer.clientY <= bar.bottom + 8) this.keepPointerPreview();
      else this.schedulePreviewExit();
    });
    if (options.source) void this.load(options.source);
  }

  private bindMedia() {
    this.mediaAbort.abort(); this.mediaAbort = new AbortController();
    const listen = (target: EventTarget, event: string, fn: EventListener) => target.addEventListener(event, fn, { signal: this.mediaAbort.signal });
    listen(this.media, 'playing', () => { this.el('.sp-poster').hidden = true; this.root.classList.remove('sp-before-play', 'sp-not-started'); });
    for (const event of ['timeupdate', 'durationchange', 'play', 'pause', 'ended', 'volumechange', 'loadedmetadata']) listen(this.media, event, () => this.render());
    for (const event of ['trackschange', 'audiotrackchange', 'subtitletrackchange', 'loadedmetadata']) listen(this.media, event, () => { this.syncAudio(); this.syncSubtitles(); this.render(); });
    listen(this.media, 'linearmode', () => { this.previewRangeSupported = false; });
    listen(this.media, 'loadeddata', () => this.refreshAutomatic());
    listen(this.media, 'waiting', () => this.message('Cargando…'));
    listen(this.media, 'playing', () => this.message(''));
    listen(this.media, 'canplay', () => this.message(''));
    listen(this.media, 'statechange', event => { const state = (event as CustomEvent).detail; if (['ready', 'playing', 'paused'].includes(state)) this.message(''); else if (['loading', 'buffering', 'seeking'].includes(state)) this.message('Cargando…'); });
    listen(this.media, 'error', event => { if (!this.hls) { const detail = (event as CustomEvent).detail; this.fail(detail?.message || this.video.error?.message || 'No se pudo reproducir la fuente. Revisa acceso, CORS y códec.'); } });
    listen(this.media, 'errordisplay', event => { const detail = (event as CustomEvent).detail; const message = detail?.message || 'El motor no pudo reproducir la fuente.'; if (/taking (?:too )?long|check your connection|read timeout|timed out|timeout at \d+|loading/i.test(message)) this.message('Cargando…'); else this.fail(message); });
    if (this.media.textTracks) for (const event of ['addtrack', 'removetrack', 'change']) listen(this.media.textTracks, event, this.subtitleChanged);
    this.nativeAudio = (this.media as HTMLVideoElement & { audioTracks?: NativeAudioTracks }).audioTracks;
    if (this.nativeAudio instanceof EventTarget) for (const event of ['addtrack', 'removetrack', 'change']) listen(this.nativeAudio, event, this.audioChanged);
  }
  async configure(value: unknown) {
    const config = parseConfig(value); this.config = config; this.episodeIndex = config.series?.index ?? config.episodeIndex ?? 0;
    this.autoThumbnails = config.autoThumbnails !== false;
    if (config.aspect) this.setAspect(config.aspect);
    if (config.tv !== undefined) this.setTVMode(config.tv);
    this.options.servers = config.servers || [];
    this.el('.sp-favorite').hidden = config.watchlist === false || !this.options.onFavorite;
    const list = this.el('.sp-server-list'); list.replaceChildren();
    for (const server of config.servers || []) {
      const button = document.createElement('button'); button.textContent = server.label + ('metadata' in server && Array.isArray(server.metadata) && server.metadata.length ? ` · ${server.metadata.join(' · ')}` : '');
      button.addEventListener('click', () => { void this.load(server.source); this.closePanels(); this.focusPrimary(); }, { signal: this.abort.signal }); list.append(button);
    }
    this.el('.sp-servers').hidden = !config.servers?.length;
    this.updateEpisodes();
    await this.load((config.series?.episodes || config.episodes)?.[this.episodeIndex] || config.source);
  }
  private updateEpisodes() {
    const config = this.config;
    const episodes = config?.series?.episodes || config?.episodes;
    const series = config?.kind === 'series';
    this.options.onPreviousEpisode = series && (episodes ? this.episodeIndex > 0 : !!config?.series?.previous) ? () => this.changeEpisode(-1) : undefined;
    this.options.onNextEpisode = series && (episodes ? this.episodeIndex < episodes.length - 1 : !!config?.series?.next) ? () => this.changeEpisode(1) : undefined;
    this.el('.sp-previous').hidden = !this.options.onPreviousEpisode;
    this.el('.sp-next').hidden = !this.options.onNextEpisode;
    this.el('.sp-episode-row').hidden = !this.options.onPreviousEpisode && !this.options.onNextEpisode;
  }
  private changeEpisode(delta: number) {
    const config = this.config; if (!config || config.kind !== 'series') return;
    const episodes = config.series?.episodes || config.episodes;
    const next = this.episodeIndex + delta;
    const source = episodes ? episodes[next] : delta < 0 ? config.series?.previous : config.series?.next;
    if (!source) return;
    if (episodes) this.episodeIndex = next;
    else config.series = delta < 0 ? { next: config.source } : { previous: config.source };
    config.source = source;
    this.updateEpisodes(); void this.load(source); this.focusPrimary();
  }
  private async loadThumbnailVtt(url: string, generation: number) {
    try { const absolute = new URL(url, location.href).href; const response = await fetch(absolute, { signal: AbortSignal.any([this.abort.signal, this.mediaAbort.signal]) });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const frames = parseThumbnailVtt(await response.text(), response.url || absolute);
      if (generation === this.generation && !this.destroyed) { this.explicitPreviews = !!frames.length; this.previewMetadataPending = false; this.setThumbnails(frames); this.refreshAutomatic(); }
    } catch (error) { if (generation === this.generation && !this.destroyed) { this.previewMetadataPending = false; this.options.onError?.(`Miniaturas WebVTT: ${(error as Error).message}`); this.refreshAutomatic(); } }
  }
  async load(source: Source): Promise<void> {
    if (this.destroyed) return;
    const generation = ++this.generation;
    this.root.classList.add('sp-not-started');
    this.automatic?.destroy(); this.automatic = undefined; this.previewReader?.destroy(); this.previewReader = undefined; this.filePreviewReader?.destroy(); this.filePreviewReader = undefined;
    if (this.previewAnimation !== undefined) cancelAnimationFrame(this.previewAnimation); this.previewAnimation = undefined;
    window.clearTimeout(this.previewExitTimer); this.previewPointerX = undefined; this.previewOnBar = false; this.root.classList.remove('sp-pointer-preview');
    window.clearTimeout(this.touchPreviewTimer); this.highlightedTime = undefined; this.pendingTouchSeek = undefined; this.previewRangeSupported = true; this.previewWindowKey = ''; this.previewAnchor = undefined; this.explicitPreviews = !!source.thumbnails?.length; this.previewMetadataPending = !!source.thumbnailVtt; this.source = undefined; this.el('.sp-filmstrip').dataset.automatic = 'false';
    const poster = this.el<HTMLImageElement>('.sp-poster');
    poster.hidden = !source.poster; poster.onerror = () => { poster.hidden = true; this.root.classList.remove('sp-before-play'); };
    if (source.poster) poster.src = source.poster; else poster.removeAttribute('src');
    this.root.classList.toggle('sp-before-play', !!source.poster);
    this.lastPaused = undefined; this.showControls();
    this.hls?.destroy(); this.hls = undefined;
    this.mediaAbort.abort();
    this.subtitleUrls.forEach(url => URL.revokeObjectURL(url)); this.subtitleUrls = [];
    this.video.pause();
    this.video.remove();
    this.el<HTMLSelectElement>('.sp-speed').value = '1';
    this.el<HTMLButtonElement>('.sp-language').hidden = false;
    this.el<HTMLButtonElement>('.sp-language').disabled = true;
    for (const name of ['audio', 'subtitle']) this.el(`.sp-${name}-wrap`).hidden = true;
    this.el<HTMLButtonElement>('.sp-quality-wrap').hidden = true;
    this.el<HTMLButtonElement>('.sp-quality-wrap').disabled = true;
    this.root.classList.remove('sp-loaded');
    this.message('');
    let url: URL;
    try { url = new URL(source.src, location.href); if (!['https:', 'http:', 'blob:'].includes(url.protocol)) throw new Error(); }
    catch { this.fail('Enter a valid HTTP(S) video URL.'); return; }
    const isHls = source.type === 'hls' || (source.type !== 'mp4' && /\.m3u8$/i.test(url.pathname));
    this.el('.sp-title').textContent = source.title || '';
    const logo = this.el<HTMLImageElement>('.sp-title-logo');
    logo.onerror = () => { logo.hidden = true; this.el('.sp-title').hidden = false; }; logo.hidden = !source.titleLogo; this.el('.sp-title').hidden = !!source.titleLogo;
    logo.alt = source.title || 'Video title'; if (source.titleLogo) logo.src = source.titleLogo; else logo.removeAttribute('src');
    this.setThumbnails(source.thumbnails || []);
    this.el('.sp-metadata').replaceChildren(...(source.metadata || []).map(text => { const span = document.createElement('span'); span.textContent = text; return span; }));
    this.closePanels();
    if (isHls) this.media = document.createElement('video');
    else {
      this.message('Preparando motor de reproducción…');
      try {
        await import('movi-player/element/slim');
        if (generation !== this.generation || this.destroyed) return;
        const movi = document.createElement('movi-player') as MoviElement;
        movi.setAttribute('nohotkeys', ''); movi.setAttribute('noerrorscreen', '');
        movi.setAttribute('preload', 'metadata'); movi.setAttribute('playsinline', '');
        movi.setAttribute('engine', 'wasm'); movi.setAttribute('buffersize', '32');
        movi.wasmUrl = this.options.wasmUrl || (await import('movi-player/movi.wasm?url')).default;
        if (generation !== this.generation || this.destroyed) return;
        this.media = movi;
      } catch { this.fail('No se pudo cargar el motor de reproducción.'); return; }
    }
    this.media.setAttribute('playsinline', '');
    const pendingMedia = this.media;
    // Movi selects external subtitles by language, so remove duplicate languages
    // before registering tracks to ensure it opens the chosen full-dialogue URL.
    const externalByLanguage = new Map<string, Subtitle>();
    for (const subtitle of source.subtitles || []) {
      const key = trackLanguage(subtitle), previous = externalByLanguage.get(key);
      if (!previous || (limitedSubtitle(previous) && !limitedSubtitle(subtitle))) externalByLanguage.set(key, subtitle);
    }
    const externalSubtitles = isHls ? [] : await Promise.all([...externalByLanguage.values()].map(async subtitle => {
      if (!/\.vtt(?:[?#]|$)/i.test(subtitle.src)) return subtitle;
      try { const response = await fetch(new URL(subtitle.src, location.href), { signal: AbortSignal.any([this.abort.signal, AbortSignal.timeout(10000)]) });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const text = normalizeSubtitleVtt(await response.text());
        const src = URL.createObjectURL(new Blob([text], { type: 'text/vtt' }));
        if (generation !== this.generation || this.destroyed) { URL.revokeObjectURL(src); return subtitle; }
        this.subtitleUrls.push(src); return { ...subtitle, src };
      } catch { if (generation === this.generation && !this.destroyed) this.options.onError?.(`No se pudo cargar el subtítulo ${subtitle.label}.`); return subtitle; }
    }));
    if (generation !== this.generation || this.destroyed) { pendingMedia.remove(); return; }
    if (!isHls) for (const subtitle of externalSubtitles) {
        const track = document.createElement('track'); track.kind = 'subtitles'; track.src = subtitle.src;
        track.label = subtitle.label; track.srclang = subtitle.language; track.default = subtitle.default || false;
        this.media.append(track);
      }
    this.root.prepend(this.media); this.bindMedia(); this.applyAspect(); this.source = source;
    if (source.startTime) this.media.addEventListener('loadedmetadata', () => { if (generation === this.generation && Number.isFinite(this.video.duration)) this.video.currentTime = Math.min(source.startTime!, Math.max(0, this.video.duration - 0.1)); }, { once: true, signal: this.mediaAbort.signal });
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
          hls.attachMedia(this.video as HTMLVideoElement); hls.loadSource(url.href);
        } else if (this.video.canPlayType('application/vnd.apple.mpegurl')) {
          this.video.src = url.href;
          if (this.options.autoplay) void this.play();
        } else { this.fail('HLS playback is not supported on this device.'); return; }
      } else {
        this.video.src = url.href;
        if (this.options.autoplay) void this.play();
      }
      this.syncAudio(); this.syncSubtitles(); this.render();
      if (source.thumbnailVtt) void this.loadThumbnailVtt(source.thumbnailVtt, generation);
    } catch { if (generation === this.generation) this.fail('Could not initialize playback. Check your connection and try again.'); }
  }
  setAspect(mode: 'fit' | 'fill' | 'stretch' | 'zoom') {
    this.aspect = mode; this.applyAspect();
    this.root.querySelectorAll<HTMLElement>('[data-aspect]').forEach(button => button.setAttribute('aria-checked', String(button.dataset.aspect === mode)));
  }
  private applyAspect() {
    const fit = { fit: 'contain', fill: 'cover', stretch: 'fill', zoom: 'zoom' } as const;
    this.root.dataset.aspect = this.aspect;
    if (this.media.tagName === 'MOVI-PLAYER') (this.media as MoviElement).objectFit = fit[this.aspect];
    else { this.media.style.objectFit = this.aspect === 'zoom' ? 'cover' : fit[this.aspect]; this.media.style.transform = this.aspect === 'zoom' ? 'scale(1.2)' : ''; }
  }
  private refreshAutomatic(anchor = this.previewAnchor ?? this.video.currentTime) {
    if (this.destroyed || !this.source || !this.autoThumbnails || this.explicitPreviews || this.previewMetadataPending) return;
    const duration = this.video.duration;
    if (!Number.isFinite(duration) || duration <= 0 || this.video.readyState < 2) return;
    const movi = this.media.tagName === 'MOVI-PLAYER' ? this.media as MoviElement : undefined;
    if (!this.automatic) {
      const generation = this.generation, media = this.media, source = this.source;
      this.automatic = new AutomaticPreviews({
        discover: async signal => {
          if (!movi) return discoverHlsImages(new URL(source.src, location.href).href, signal);
          const core = movi.player; if (!core) return [];
          const chapters = core.getChapters().filter(chapter => chapter.image).map(chapter => ({ time: chapter.start, end: chapter.end, src: new URL(chapter.image!, new URL(source.src, location.href)).href }));
          await core.whenStoryboardReady();
          return chapters;
        },
        frame: async time => {
          if (generation !== this.generation || this.destroyed) return null;
          if (movi?.player) {
            if (!this.previewRangeSupported) return null;
            this.filePreviewReader ||= new FilePreviewReader(new URL(source.src, location.href).href);
            return this.filePreviewReader.frame(time);
          }
          this.previewReader ||= new HlsPreviewReader(new URL(source.src, location.href).href);
          return this.previewReader.frame(time);
        },
        update: (times, entries, pending) => {
          if (generation !== this.generation || this.destroyed || this.media !== media) return;
          this.el('.sp-filmstrip').dataset.automatic = 'true';
          this.el('.sp-filmstrip').style.setProperty('--sp-frame-width', `${100 / Math.max(1, times.length)}%`);
          const key = times.join(',');
          if (key !== this.previewWindowKey) { this.previewWindowKey = key; this.setThumbnails(times.map((time, i) => entries[i] || { time, src: '' })); }
          times.forEach((time, i) => {
            const frame = entries[i]; if (!frame) return;
            const previous = this.thumbnails[i]; if (!previous || previous.time !== time || previous.src === frame.src) return;
            this.thumbnails[i] = frame;
            const button = this.el('.sp-filmstrip').children[i] as HTMLElement | undefined;
            const image = button?.querySelector('img'); if (image) {
              if (frame.xywh && button && !button.querySelector('.sp-sprite')) {
                const [x, y, width, height] = frame.xywh;
                const crop = document.createElement('span'); crop.className = 'sp-sprite';
                button.insertBefore(crop, image); crop.append(image);
                image.addEventListener('load', () => { image.style.width = `${image.naturalWidth * 100 / width}%`; image.style.height = 'auto'; image.style.maxWidth = 'none'; image.style.position = 'absolute'; image.style.left = `${-x * 100 / width}%`; image.style.top = `${-y * 100 / height}%`; }, { once: true });
              }
              image.dataset.reveal = 'true'; image.src = frame.src; image.hidden = false; button?.classList.remove('sp-scene-pending');
            }
          });
          this.el('.sp-filmstrip').dataset.previews = entries.some(Boolean) ? 'ready' : pending ? 'pending' : 'unavailable';
          if (!pending && !entries.some(Boolean)) { this.el('.sp-filmstrip').hidden = true; this.root.classList.remove('sp-has-scenes'); }
        }
      });
    }
    const active = (!this.controlsHidden || !this.video.paused) && this.visibleInViewport && !document.hidden && !this.root.classList.contains('sp-loading');
    this.automatic.setActive(active);
    if (active && this.previewAnimation === undefined) {
      const count = this.root.classList.contains('sp-compact') ? 4 : 8;
      const bounds = this.el('.sp-filmstrip').getBoundingClientRect();
      const slot = this.previewPointerX !== undefined && bounds.width ? Math.max(0, Math.min(count - 1, Math.floor((this.previewPointerX - bounds.left) / bounds.width * count))) : Math.floor(count / 2);
      this.automatic.window(Number.isFinite(anchor) ? anchor : 0, duration, count, slot);
    }
  }
  setTVMode(enabled: boolean) { this.root.classList.toggle('sp-tv', enabled); }
  private hasOpenPanel() { return ['server', 'settings', 'language', 'quality', 'aspect'].some(name => !this.el(`.sp-${name}-panel`).hidden); }
  private showControls() {
    if (this.destroyed) return;
    this.controlsHidden = false; this.root.classList.remove('sp-controls-hidden'); this.scheduleHide(); this.refreshAutomatic();
  }
  private scheduleHide() {
    window.clearTimeout(this.hideTimer);
    if (this.destroyed || this.video.paused || this.hasOpenPanel() || this.draggingControl || this.hoveringControl || this.previewPointerX !== undefined || this.root.classList.contains('sp-loading')) return;
    this.hideTimer = window.setTimeout(() => this.hideControls(), 3000);
  }
  private hideControls() {
    window.clearTimeout(this.hideTimer);
    if (this.destroyed || this.video.paused || this.hasOpenPanel() || this.draggingControl || this.hoveringControl || this.previewPointerX !== undefined || this.root.classList.contains('sp-loading')) return;
    if (this.root.contains(document.activeElement)) this.root.focus({ preventScroll: true });
    this.controlsHidden = true; this.root.classList.add('sp-controls-hidden'); this.refreshAutomatic();
  }
  private closePanels() {
    for (const name of ['settings', 'server', 'language', 'quality', 'aspect']) this.el(`.sp-${name}-panel`).hidden = true;
    for (const name of ['settings', 'servers', 'language', 'quality-button', 'aspect']) this.el(`.sp-${name}`).setAttribute('aria-expanded', 'false');
    this.scheduleHide();
  }
  private seekBy(seconds: number) { if (Number.isFinite(this.video.duration)) this.video.currentTime = Math.max(0, Math.min(this.video.duration, this.video.currentTime + seconds)); }
  private focusPrimary() { if (getComputedStyle(this.el('.sp-play')).visibility === 'hidden') this.root.focus(); else this.el('.sp-play').focus(); }
  private navigate(event: KeyboardEvent): boolean {
    if (!this.root.classList.contains('sp-tv')) return false;
    if (['Escape', 'Backspace', 'BrowserBack', 'GoBack'].includes(event.key) || event.keyCode === 10009) {
      event.preventDefault();
      if (['server', 'settings', 'language', 'quality', 'aspect'].some(name => !this.el(`.sp-${name}-panel`).hidden)) { this.closePanels(); this.focusPrimary(); }
      else this.options.onBack?.();
      return true;
    }
    if (!event.key.startsWith('Arrow')) return false;
    const active = document.activeElement as HTMLElement;
    // Native select popups handle their own directional input.
    if (active instanceof HTMLSelectElement && ['ArrowLeft', 'ArrowRight'].includes(event.key)) {
      event.preventDefault(); const step = event.key === 'ArrowRight' ? 1 : -1;
      active.selectedIndex = Math.max(0, Math.min(active.options.length - 1, active.selectedIndex + step));
      active.dispatchEvent(new Event('change', { bubbles: true })); return true;
    }
    if (active?.matches('input[type=range]') && ['ArrowLeft', 'ArrowRight'].includes(event.key)) return false;
    const panel = ['server', 'settings', 'language', 'quality', 'aspect'].map(name => this.el(`.sp-${name}-panel`)).find(el => !el.hidden) || this.root;
    const targets = Array.from(panel.querySelectorAll<HTMLElement>('button:not(:disabled), input:not(:disabled), select:not(:disabled)')).filter(el => el.getClientRects().length && getComputedStyle(el).visibility !== 'hidden' && !el.closest('[hidden]'));
    event.preventDefault();
    if (!targets.includes(active)) { (panel === this.root && targets.includes(this.el('.sp-play')) ? this.el('.sp-play') : targets[0])?.focus(); return true; }
    if (active === this.el('.sp-play') && ['ArrowLeft', 'ArrowRight'].includes(event.key)) {
      const episode = this.el(event.key === 'ArrowLeft' ? '.sp-previous' : '.sp-next');
      if (targets.includes(episode)) { episode.focus(); return true; }
    }
    if (panel === this.root && event.key === 'ArrowUp' && active.closest('.sp-bottom')) {
      const frame = this.root.querySelector<HTMLElement>('.sp-scene-preview') || this.root.querySelector<HTMLElement>('.sp-scene-current') || this.root.querySelector<HTMLElement>('.sp-scene');
      if (frame && targets.includes(frame)) { frame.focus(); return true; }
    }
    const rect = active.getBoundingClientRect(), x = rect.x + rect.width / 2, y = rect.y + rect.height / 2;
    const horizontal = ['ArrowLeft', 'ArrowRight'].includes(event.key), sign = ['ArrowLeft', 'ArrowUp'].includes(event.key) ? -1 : 1;
    const ranked = targets.filter(el => el !== active).map(el => {
      const r = el.getBoundingClientRect(), dx = r.x + r.width / 2 - x, dy = r.y + r.height / 2 - y;
      return { el, forward: (horizontal ? dx : dy) * sign, score: Math.abs(horizontal ? dx : dy) + Math.abs(horizontal ? dy : dx) * 3 };
    }).filter(item => item.forward > 8).sort((a, b) => a.score - b.score);
    ranked[0]?.el.focus(); return true;
  }
  async play() { try { await this.video.play(); } catch (error) { if ((error as DOMException).name !== 'AbortError') this.message('Press play to start. If playback fails, check the source format.'); } }
  pause() { this.video.pause(); }
  async toggle() { if (!this.video.currentSrc && !this.hls) return; if (this.video.paused) await this.play(); else this.pause(); }
  private async seekAndPlay(target: number) {
    if (!Number.isFinite(this.video.duration)) return;
    this.video.currentTime = Math.max(0, Math.min(target, this.video.duration - .1));
    await this.play();
  }
  destroy() { if (this.previewAnimation !== undefined) cancelAnimationFrame(this.previewAnimation); window.clearTimeout(this.previewExitTimer); window.clearTimeout(this.hideTimer); window.clearTimeout(this.touchPreviewTimer); this.destroyed = true; ++this.generation; this.abort.abort(); this.observer.disconnect(); this.viewportObserver.disconnect(); this.automatic?.destroy(); this.previewReader?.destroy(); this.filePreviewReader?.destroy(); this.hls?.destroy(); this.video.pause(); this.video.removeAttribute('src'); this.mediaAbort.abort(); this.subtitleUrls.forEach(url => URL.revokeObjectURL(url)); this.video.remove(); this.root.remove(); }
  private message(message: string) {
    const loading = /loading|buffering|cargando|preparando|taking (?:too )?long|check your connection|read timeout|timed out|timeout at \d+/i.test(message);
    this.el('.sp-spinner').hidden = !loading;
    if (loading && document.activeElement === this.el('.sp-play')) this.root.focus({ preventScroll: true });
    this.root.classList.toggle('sp-loading', loading);
    this.root.setAttribute('aria-busy', String(loading));
    this.el('.sp-message').textContent = loading ? '' : message;
    if (loading || message) this.showControls(); else { this.scheduleHide(); this.refreshAutomatic(); }
  }
  private fail(message: string) { this.message(message); if (!this.root.classList.contains('sp-loading')) this.options.onError?.(message); }
  private select(selector: string, choices: { value: number; label: string }[], selected: number) {
    const select = this.el<HTMLSelectElement>(selector); select.replaceChildren(...choices.map(choice => new Option(choice.label, String(choice.value)))); select.value = String(selected);
    const list = this.root.querySelector<HTMLElement>(`${selector}-list`);
    if (list) {
      const focused = list.contains(document.activeElement) ? (document.activeElement as HTMLElement).dataset.value : undefined;
      list.replaceChildren(...choices.map(choice => { const button = document.createElement('button'); button.type = 'button'; button.dataset.value = String(choice.value); button.textContent = choice.label; button.setAttribute('role', 'radio'); button.setAttribute('aria-checked', String(choice.value === selected)); button.addEventListener('click', () => { select.value = String(choice.value); select.dispatchEvent(new Event('change', { bubbles: true })); this.select(selector, choices, choice.value); }, { signal: this.abort.signal }); return button; }));
      if (focused !== undefined) list.querySelector<HTMLElement>(`[data-value="${focused}"]`)?.focus();
    }
  }
  private syncQuality() {
    const levels = this.hls?.levels || [];
    this.el<HTMLButtonElement>('.sp-quality-wrap').hidden = levels.length < 2;
    this.el<HTMLButtonElement>('.sp-quality-wrap').disabled = levels.length < 2;
    this.el('.sp-quality-wrap').title = levels.length < 2 ? 'Esta fuente no ofrece variantes de calidad' : 'Seleccionar calidad';
    this.select('.sp-quality', [{ value: -1, label: 'Auto' }, ...levels.map((level, i) => ({ value: i, label: level.height ? `${level.height}p` : `${Math.round(level.bitrate / 1000)} kbps` }))], this.hls?.autoLevelEnabled ? -1 : this.hls?.currentLevel ?? -1);
  }
  private syncAudio() {
    if (this.media.tagName === 'MOVI-PLAYER') this.nativeAudio = (this.media as MoviElement).audioTracks as unknown as NativeAudioTracks;
    const tracks = this.hls ? this.hls.audioTracks : this.nativeAudio ? Array.from({ length: this.nativeAudio.length }, (_, i) => this.nativeAudio![i]) : [];
    this.el('.sp-audio-wrap').hidden = tracks.length < 1;
    const choices = tracks.map((track, i) => ({ value: i, label: trackLanguage(track) }));
    this.syncLanguageButton();
    this.select('.sp-audio', choices, this.hls?.audioTrack ?? (this.nativeAudio ? Array.from({ length: this.nativeAudio.length }, (_, i) => this.nativeAudio![i]).findIndex(t => t.enabled) : 0));
  }
  private syncSubtitles() {
    const movi = this.media.tagName === 'MOVI-PLAYER' ? this.media as MoviElement : undefined;
    const embedded = movi?.player?.getSubtitleTracks() || [];
    const external = movi?.getSubtitleLangs() || [];
    const tracks = this.hls ? this.hls.subtitleTracks : movi ? [...embedded, ...external.map(t => ({ label: t.label, language: t.lang }))] : Array.from(this.video.textTracks || []);
    this.el('.sp-subtitle-wrap').hidden = tracks.length === 0;
    const choices = tracks.map((track, i) => ({ value: i, label: trackLanguage(track) }));
    // One subtitle per language; prefer full dialogue over forced/sign-only tracks.
    const preferred = new Map<string, { value: number; label: string; score: number }>();
    choices.forEach(choice => {
      const track = tracks[choice.value] as { forced?: boolean; name?: string; label?: string; kind?: string };
      const limited = limitedSubtitle(track);
      const score = limited ? 0 : 1;
      if (!preferred.has(choice.label) || score > preferred.get(choice.label)!.score) preferred.set(choice.label, { ...choice, score });
    });
    const activeExternal = external.findIndex(t => t.active);
    const selected = this.hls ? this.hls.subtitleTrack : movi ? activeExternal >= 0 ? embedded.length + activeExternal : embedded.findIndex(t => t.id === movi.player?.trackManager.getActiveSubtitleTrack()?.id) : Array.from(this.video.textTracks || []).findIndex(t => t.mode === 'showing');
    this.syncLanguageButton();
    const visible = [...preferred.values()];
    const selectedLanguage = choices.find(choice => choice.value === selected)?.label;
    this.select('.sp-subtitles', [{ value: -1, label: 'Desactivados' }, ...visible], visible.find(choice => choice.label === selectedLanguage)?.value ?? -1);
  }
  private syncLanguageButton() {
    this.options.onTracks?.({ audio: this.hls?.audioTracks.length ?? this.nativeAudio?.length ?? 0, subtitles: this.hls?.subtitleTracks.length ?? (this.media.tagName === 'MOVI-PLAYER' ? ((this.media as MoviElement).player?.getSubtitleTracks().length ?? 0) + (this.media as MoviElement).getSubtitleLangs().length : this.video.textTracks?.length ?? 0) });
    this.el<HTMLButtonElement>('.sp-language').hidden = false;
    this.el<HTMLButtonElement>('.sp-language').disabled = this.el('.sp-audio-wrap').hidden && this.el('.sp-subtitle-wrap').hidden;
  }
  private setThumbnails(thumbnails: Thumbnail[]) {
    this.thumbnails = thumbnails.filter(t => Number.isFinite(t.time) && t.time >= 0).sort((a, b) => a.time - b.time);
    const strip = this.el('.sp-filmstrip');
    const focusedTime = this.keyboardNavigation && this.source && document.activeElement?.classList.contains('sp-scene') ? Number((document.activeElement as HTMLElement).dataset.time) : undefined;
    strip.replaceChildren(); strip.hidden = !this.thumbnails.length;
    for (const thumbnail of this.thumbnails) {
      const button = document.createElement('button'); button.className = 'sp-scene'; button.type = 'button'; button.dataset.time = String(thumbnail.time);
      button.setAttribute('aria-label', `Seek to ${time(thumbnail.time)}`);
      const img = document.createElement('img'); if (thumbnail.src) img.src = thumbnail.src; else { img.hidden = true; button.classList.add('sp-scene-pending'); } img.alt = ''; img.loading = 'eager';
      img.addEventListener('load', () => {
        if (img.dataset.reveal !== 'true') return;
        delete img.dataset.reveal;
        if (!matchMedia('(prefers-reduced-motion: reduce)').matches) img.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 180, easing: 'ease-out' });
      }, { signal: this.abort.signal });
      if (thumbnail.xywh) {
        const [x, y, width, height] = thumbnail.xywh;
        const crop = document.createElement('span'); crop.className = 'sp-sprite'; crop.style.aspectRatio = `${width}/${height}`;
        img.addEventListener('load', () => { const scale = 100 / width; img.style.width = `${img.naturalWidth * scale}%`; img.style.height = 'auto'; img.style.maxWidth = 'none'; img.style.position = 'absolute'; img.style.left = `${-x * scale}%`; img.style.top = `${-y / height * 100}%`; });
        crop.append(img); button.append(crop);
      }
      const stamp = document.createElement('span'); stamp.className = 'sp-scene-time'; stamp.textContent = time(thumbnail.time); if (!thumbnail.xywh) button.append(img); button.append(stamp);
      button.addEventListener('click', () => { void this.seekAndPlay(thumbnail.time); }, { signal: this.abort.signal });
      button.addEventListener('pointerenter', event => { if (event.pointerType !== 'touch') { this.highlightedTime = thumbnail.time; this.syncPreviewHighlight(); } }, { signal: this.abort.signal });
      button.addEventListener('pointerleave', event => { if (event.pointerType !== 'touch' && !this.keyboardNavigation && this.previewPointerX === undefined) { this.highlightedTime = undefined; this.syncPreviewHighlight(); } }, { signal: this.abort.signal });
      button.addEventListener('pointerdown', event => { if (event.pointerType === 'touch') { window.clearTimeout(this.touchPreviewTimer); this.highlightedTime = thumbnail.time; this.syncPreviewHighlight(); } }, { signal: this.abort.signal });
      button.addEventListener('focus', () => { if (this.keyboardNavigation) { this.highlightedTime = thumbnail.time; this.syncPreviewHighlight(); button.scrollIntoView({ block: 'nearest', inline: 'nearest' }); } }, { signal: this.abort.signal });
      button.addEventListener('blur', () => { if (this.keyboardNavigation) { this.highlightedTime = undefined; this.syncPreviewHighlight(); } }, { signal: this.abort.signal });
      strip.append(button);
    }
    this.root.classList.toggle('sp-has-scenes', !!this.thumbnails.length);
    this.syncPreviewHighlight();
    if (focusedTime !== undefined && this.thumbnails.length) {
      const nearest = this.thumbnails.reduce((best, item, i) => Math.abs(item.time - focusedTime) < Math.abs(this.thumbnails[best].time - focusedTime) ? i : best, 0);
      (strip.children[nearest] as HTMLElement)?.focus();
    }
  }
  private flushPointerPreview() {
    if (this.previewAnimation === undefined) return;
    cancelAnimationFrame(this.previewAnimation); this.previewAnimation = undefined;
    this.syncPreviewHighlight(); this.refreshAutomatic();
  }
  private keepPointerPreview() { window.clearTimeout(this.previewExitTimer); this.previewExitTimer = undefined; }
  private schedulePreviewExit() {
    if (this.previewPointerX === undefined || this.previewExitTimer !== undefined) return;
    this.previewExitTimer = window.setTimeout(() => this.releasePointerPreview(), 160);
  }
  private releasePointerPreview() {
    if (this.previewAnimation !== undefined) cancelAnimationFrame(this.previewAnimation); this.previewAnimation = undefined;
    this.keepPointerPreview();
    if (this.previewPointerX === undefined) return;
    this.previewPointerX = undefined; this.previewOnBar = false; this.previewAnchor = undefined; this.highlightedTime = undefined;
    this.root.classList.remove('sp-pointer-preview');
    const strip = this.el('.sp-filmstrip');
    strip.querySelectorAll<HTMLElement>('.sp-scene').forEach(frame => frame.style.removeProperty('--sp-preview-arrow'));
    this.syncPreviewHighlight(); this.refreshAutomatic(); this.scheduleHide();
  }
  private alignFilmstrip() {
    const strip = this.el('.sp-filmstrip'), bar = this.el('.sp-seek');
    const bounds = strip.getBoundingClientRect(), timeline = bar.getBoundingClientRect();
    if (!bounds.width || !timeline.width) return;
    const style = getComputedStyle(strip);
    if (Math.abs(bounds.left - timeline.left) > .5 || Math.abs(bounds.right - timeline.right) > .5) {
      strip.style.marginLeft = `${parseFloat(style.marginLeft) + timeline.left - bounds.left}px`;
      strip.style.marginRight = `${parseFloat(style.marginRight) + bounds.right - timeline.right}px`;
    }
  }
  private syncPreviewHighlight() {
    this.alignFilmstrip();
    const frames = Array.from(this.el('.sp-filmstrip').querySelectorAll<HTMLElement>('.sp-scene'));
    const index = this.highlightedTime !== undefined && Number.isFinite(this.highlightedTime) && this.thumbnails.length ? this.thumbnails.reduce((last, item, i) => item.time <= this.highlightedTime! ? i : last, 0) : -1;
    this.el('.sp-filmstrip').classList.toggle('sp-previewing', index >= 0);
    frames.forEach((frame, i) => frame.classList.toggle('sp-scene-preview', i === index));
    if (index >= 0 && this.previewPointerX !== undefined && this.previewOnBar) {
      const strip = this.el('.sp-filmstrip'), frame = frames[index] as HTMLElement;
      this.root.classList.add('sp-pointer-preview');
      const rect = frame.getBoundingClientRect();
      frame.style.setProperty('--sp-preview-arrow', `${Math.max(9, Math.min(rect.width - 9, this.previewPointerX - rect.left))}px`);
    }

  }
  private render() {
    const v = this.video;
    const scene = this.thumbnails.reduce((last, t, i) => t.time <= v.currentTime ? i : last, -1);
    this.el('.sp-filmstrip').querySelectorAll('button').forEach((button, i) => { button.classList.toggle('sp-scene-current', i === scene); button.setAttribute('aria-current', String(i === scene)); });
    if (this.lastPaused !== v.paused) {
      this.lastPaused = v.paused;
      this.el('.sp-play').innerHTML = icon(v.paused ? 'play' : 'pause');
      this.el('.sp-play').setAttribute('aria-label', v.paused ? 'Play' : 'Pause');
      this.showControls();
    }
    this.el('.sp-current').textContent = time(this.pendingTouchSeek ?? v.currentTime);
    this.el('.sp-duration').textContent = time(v.duration || 0);
    this.alignFilmstrip();
    const seek = this.el('.sp-seek');
    const progress = Number.isFinite(v.duration) && v.duration > 0 ? Math.max(0, Math.min(100, v.currentTime / v.duration * 100)) : 0;
    seek.setAttribute('aria-valuenow', String(Math.round(progress)));
    seek.style.setProperty('--sp-progress', `${progress}%`);
    this.el<HTMLInputElement>('.sp-volume').value = String(v.muted ? 0 : v.volume);
    const mute = this.el('.sp-mute'), silent = v.muted || v.volume === 0;
    if (mute.dataset.silent !== String(silent)) { mute.dataset.silent = String(silent); mute.innerHTML = icon(silent ? 'mute' : 'volume'); }
    mute.setAttribute('aria-label', v.muted ? 'Unmute' : 'Mute');
    this.refreshAutomatic();
  }
  private async fullscreen() {
    try {
      if (document.fullscreenElement === this.root) await document.exitFullscreen();
      else if (this.root.requestFullscreen) await this.root.requestFullscreen();
      else (this.video as HTMLVideoElement & { webkitEnterFullscreen?: () => void }).webkitEnterFullscreen?.();
    } catch { this.message('Fullscreen is unavailable in this context.'); }
  }
  private key(event: KeyboardEvent) {
    this.releasePointerPreview();
    this.keyboardNavigation = true; this.hoveringControl = false; this.root.dataset.interaction = 'remote';
    if (this.controlsHidden && ['Enter', ' ', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(event.key)) {
      event.preventDefault(); this.showControls(); this.focusPrimary(); return;
    }
    this.showControls();
    if (this.navigate(event)) return;
    if (event.key === 'Escape') { this.closePanels(); this.focusPrimary(); }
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
