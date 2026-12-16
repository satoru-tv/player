import type Hls from 'hls.js';
import type { Thumbnail } from './player';

const attributes = (line: string) => Object.fromEntries(Array.from(line.matchAll(/([A-Z0-9-]+)=("[^"]*"|[^,]*)/g), match => [match[1], match[2].replace(/^"|"$/g, '')]));
const absolute = (value: string, base: string) => { const url = new URL(value, base); if (!['http:', 'https:'].includes(url.protocol)) throw new Error('Unsupported image URL'); return url.href; };

/** Standard HLS image playlists advertise timed JPEGs/sprites, not video frames. */
export async function discoverHlsImages(url: string, signal: AbortSignal): Promise<Thumbnail[]> {
  const response = await fetch(url, { signal }); if (!response.ok) return [];
  const manifest = await response.text();
  const imageLine = manifest.split(/\r?\n/).find(line => line.startsWith('#EXT-X-IMAGE-STREAM-INF:'));
  if (!imageLine) return [];
  const uri = attributes(imageLine).URI; if (!uri) return [];
  const imageUrl = absolute(uri, response.url || url);
  const images = await fetch(imageUrl, { signal }); if (!images.ok) return [];
  const lines = (await images.text()).split(/\r?\n/);
  const frames: Thumbnail[] = [];
  let cursor = 0, duration = 0, tile: Record<string, string> = {};
  for (const line of lines) {
    if (line.startsWith('#EXTINF:')) duration = Number(line.slice(8).split(',')[0]);
    else if (line.startsWith('#EXT-X-TILES:')) tile = attributes(line);
    else if (line.trim() && !line.startsWith('#') && Number.isFinite(duration) && duration > 0) {
      const src = absolute(line.trim(), images.url || imageUrl);
      const [columns, rows] = (tile.LAYOUT || '1x1').split('x').map(Number);
      const [width, height] = (tile.RESOLUTION || '0x0').split('x').map(Number);
      const count = Math.min(10000, Math.max(1, columns * rows || 1));
      const step = Number(tile.DURATION) || duration / count;
      if (step <= 0) continue;
      for (let i = 0; i < count && i * step < duration; i++) {
        const frame: Thumbnail = { time: cursor + i * step, end: cursor + Math.min(duration, (i + 1) * step), src };
        if (Number.isFinite(width) && Number.isFinite(height) && width > 0 && height > 0) frame.xywh = [i % columns * width, Math.floor(i / columns) * height, width, height];
        frames.push(frame);
      }
      cursor += duration; duration = 0; tile = {};
    }
  }
  return frames;
}

/** A separate, paused low-rendition reader; seeking it never moves main playback. */
export class HlsPreviewReader {
  private video = document.createElement('video');
  private hls?: Hls;
  private abort = new AbortController();
  private initialization?: Promise<void>;
  private destroyed = false;
  constructor(private url: string) {
    this.video.muted = true; this.video.playsInline = true; this.video.crossOrigin = 'anonymous'; this.video.preload = 'metadata';
  }
  private initialize(): Promise<void> {
    return this.initialization ||= (async () => {
      const { default: Engine } = await import('hls.js');
      if (this.destroyed) throw new Error('Aborted');
      if (Engine.isSupported()) {
        const hls = this.hls = new Engine({ autoStartLoad: false, startLevel: 0, maxBufferLength: 3, maxMaxBufferLength: 5, backBufferLength: 0, enableWorker: true });
        await new Promise<void>((resolve, reject) => {
          const timer = window.setTimeout(() => finish(new Error('Preview manifest timeout')), 15000);
          const finish = (error?: Error) => { clearTimeout(timer); this.abort.signal.removeEventListener('abort', cancel); error ? reject(error) : resolve(); };
          const cancel = () => finish(new Error('Aborted'));
          this.abort.signal.addEventListener('abort', cancel, { once: true });
          hls.once(Engine.Events.MANIFEST_PARSED, () => { hls.currentLevel = 0; finish(); });
          hls.on(Engine.Events.ERROR, (_, data) => { if (data.fatal) finish(new Error(data.details)); });
          hls.attachMedia(this.video); hls.loadSource(this.url);
        });
      } else if (this.video.canPlayType('application/vnd.apple.mpegurl')) this.video.src = this.url;
      else throw new Error('HLS previews unavailable');
    })();
  }
  private waitFor(predicate: () => boolean): Promise<void> {
    if (this.destroyed) return Promise.reject(new Error('Aborted'));
    if (predicate()) return Promise.resolve();
    return new Promise((resolve, reject) => {
      const events = ['loadedmetadata', 'loadeddata', 'canplay', 'seeked', 'timeupdate', 'error'];
      const cleanup = () => { clearTimeout(timer); for (const event of events) this.video.removeEventListener(event, check); this.abort.signal.removeEventListener('abort', cancel); };
      const check = () => { if (this.video.error) { cleanup(); reject(new Error('Preview decode failed')); } else if (predicate()) { cleanup(); resolve(); } };
      const cancel = () => { cleanup(); reject(new Error('Aborted')); };
      const timer = window.setTimeout(() => { cleanup(); reject(new Error('Preview seek timeout')); }, 15000);
      for (const event of events) this.video.addEventListener(event, check);
      this.abort.signal.addEventListener('abort', cancel, { once: true });
    });
  }
  async frame(time: number): Promise<Blob | null> {
    try {
      await this.initialize(); if (this.destroyed) return null;
      this.hls?.startLoad(time);
      await this.waitFor(() => this.video.readyState >= 1);
      this.video.currentTime = Math.min(time, Math.max(0, this.video.duration - .1));
      await this.waitFor(() => !this.video.seeking && this.video.readyState >= 2);
      const canvas = document.createElement('canvas'); canvas.width = 240; canvas.height = Math.max(1, Math.round(240 * this.video.videoHeight / this.video.videoWidth));
      canvas.getContext('2d')!.drawImage(this.video, 0, 0, canvas.width, canvas.height);
      return await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/jpeg', .7));
    } catch { return null; }
    finally { this.hls?.stopLoad(); }
  }
  destroy() { this.destroyed = true; this.abort.abort(); this.hls?.destroy(); this.video.pause(); this.video.removeAttribute('src'); this.video.load(); }
}

/** Lazy, independently cancellable software preview decoder on a worker thread. */
export class FilePreviewReader {
  private worker?: Worker;
  private serial = 0;
  private destroyed = false;
  private pending?: { id: number; resolve: (blob: Blob | null) => void; timer: number };
  constructor(private url: string) {}
  frame(time: number): Promise<Blob | null> {
    if (this.destroyed || this.pending || typeof Worker === 'undefined' || typeof OffscreenCanvas === 'undefined') return Promise.resolve(null);
    if (!this.worker) {
      this.worker = new Worker(new URL('./preview.worker.ts', import.meta.url), { type: 'module' });
      this.worker.onmessage = event => { if (event.data.id === this.pending?.id) this.finish(event.data.blob); };
      this.worker.onerror = () => this.reset();
    }
    return new Promise(resolve => {
      const id = ++this.serial;
      this.pending = { id, resolve, timer: window.setTimeout(() => this.reset(), 30000) };
      this.worker!.postMessage({ id, url: this.url, time });
    });
  }
  private finish(blob: Blob | null) { const pending = this.pending; this.pending = undefined; if (pending) { clearTimeout(pending.timer); pending.resolve(blob); } }
  private reset() { this.worker?.terminate(); this.worker = undefined; this.finish(null); }
  destroy() { this.destroyed = true; this.reset(); }
}

interface Entry { frame: Thumbnail; owned: boolean; bytes: number }
/** Only the current window is queued; no whole-video generateTimeline call. */
export class AutomaticPreviews {
  private cache = new Map<number, Entry>();
  private failed = new Set<number>();
  private cacheBytes = 0;
  private desired: number[] = [];
  private running = false;
  private active = true;
  private destroyed = false;
  private metadata: Thumbnail[] = [];
  private abort = new AbortController();
  private discoveryDone = false;
  constructor(private options: {
    discover: (signal: AbortSignal) => Promise<Thumbnail[]>;
    frame: (time: number) => Promise<Blob | null>;
    update: (times: number[], entries: (Thumbnail | undefined)[], pending: boolean) => void;
    idle?: () => void;
    cacheMaxEntries?: number;
    cacheMaxBytes?: number;
  }) {
    void options.discover(this.abort.signal).then(frames => { if (!this.destroyed) this.metadata = frames; }).catch(() => {}).finally(() => { this.discoveryDone = true; this.pump(); });
  }
  window(anchor: number, duration: number, count: number, anchorSlot = Math.floor(count / 2)) {
    if (!Number.isFinite(duration) || duration <= 0 || this.destroyed) return;
    const step = Math.max(.001, Math.min(15, duration / count));
    const start = Math.max(0, Math.min(Math.floor(anchor / step) - Math.max(0, Math.min(count - 1, anchorSlot)), Math.max(0, Math.ceil(duration / step) - count)));
    this.desired = Array.from({ length: count }, (_, i) => Math.round(Math.min(duration - .1, (start + i) * step) * 1000) / 1000).filter((time, i, values) => time >= 0 && values.indexOf(time) === i);
    // Refresh recency on a revisit; publishing never calls the decoder again.
    for (const time of this.desired) {
      const entry = this.cache.get(time);
      if (entry) { this.cache.delete(time); this.cache.set(time, entry); }
    }
    this.publish(); this.pump();
  }
  setActive(active: boolean) { this.active = active; if (active) this.pump(); else this.options.idle?.(); }
  private publish() { if (!this.destroyed) this.options.update(this.desired, this.desired.map(time => this.cache.get(time)?.frame), this.desired.some(time => !this.cache.has(time) && !this.failed.has(time))); }
  private pump() {
    if (this.running || this.destroyed || !this.active || !this.discoveryDone) return;
    this.running = true;
    void (async () => {
      while (!this.destroyed && this.active) {
        const time = this.desired.find(value => !this.cache.has(value) && !this.failed.has(value));
        if (time === undefined) break;
        let frame = this.metadata.find((item, i) => item.time <= time && time < (item.end ?? this.metadata[i + 1]?.time ?? Infinity));
        let owned = false, bytes = 0;
        if (frame) frame = { ...frame, time };
        else {
          let blob: Blob | null = null;
          try { blob = await this.options.frame(time); } catch { /* A failed preview must not stop the movie. */ }
          if (this.destroyed) break;
          if (blob) { frame = { time, src: URL.createObjectURL(blob) }; owned = true; bytes = blob.size; }
        }
        if (frame) {
          this.cache.set(time, { frame, owned, bytes }); this.cacheBytes += bytes;
          while (this.cache.size > Math.max(this.desired.length, this.options.cacheMaxEntries ?? 1024) || this.cacheBytes > (this.options.cacheMaxBytes ?? 32 * 1024 * 1024)) {
            const key = Array.from(this.cache.keys()).find(key => !this.desired.includes(key)); if (key === undefined) break;
            const entry = this.cache.get(key)!; if (entry.owned) URL.revokeObjectURL(entry.frame.src); this.cache.delete(key); this.cacheBytes -= entry.bytes;
          }
        } else { this.failed.add(time); while (this.failed.size > 64) this.failed.delete(this.failed.values().next().value!); }
        this.publish();
      }
    })().finally(() => { this.running = false;
      if (!this.destroyed && this.active && this.desired.some(time => !this.cache.has(time) && !this.failed.has(time))) queueMicrotask(() => this.pump());
      else this.options.idle?.();
    });
  }
  destroy() {
    this.destroyed = true; this.abort.abort();
    for (const entry of this.cache.values()) if (entry.owned) URL.revokeObjectURL(entry.frame.src);
    this.cache.clear(); this.cacheBytes = 0; this.failed.clear(); this.options.idle?.();
  }
}
