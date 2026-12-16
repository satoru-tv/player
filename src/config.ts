import type { Source } from './player';

export interface PlayerConfig {
  /** Legacy input; normalized internally from the first server. */
  source?: Source;
  title?: string;
  logo?: string;
  poster?: string;
  year?: number;
  startTime?: number;
  metadata?: string[];
  contentWarnings?: string[];
  kind?: 'movie' | 'series';
  series?: { previous?: Source; next?: Source; episodes?: Source[]; index?: number };
  servers?: (Partial<Source> & { label: string; source?: Source })[];
  episodes?: Source[];
  episodeIndex?: number;
  tv?: boolean;
  watchlist?: boolean;
  autoThumbnails?: boolean;
  aspect?: 'fit' | 'fill' | 'stretch' | 'zoom';
}

function record(value: unknown): value is Record<string, unknown> { return !!value && typeof value === 'object' && !Array.isArray(value); }
function url(value: unknown, path: string) {
  if (typeof value !== 'string' || !value.trim()) throw new Error(`${path}: se requiere una URL.`);
  const parsed = new URL(value, location.href);
  if (!['https:', 'http:', 'blob:'].includes(parsed.protocol)) throw new Error(`${path}: usa HTTP(S) o una ruta de archivo.`);
}
function source(value: unknown, path: string) {
  if (!record(value)) throw new Error(`${path}: se requiere un objeto.`);
  url(value.src, `${path}.src`);
  if (value.type !== undefined && !['hls', 'mp4', 'mkv', 'auto'].includes(String(value.type))) throw new Error(`${path}.type: usa auto, hls, mp4 o mkv.`);
  for (const key of ['title', 'titleLogo', 'poster', 'thumbnailVtt']) if (value[key] !== undefined && typeof value[key] !== 'string') throw new Error(`${path}.${key}: se requiere texto.`);
  for (const key of ['titleLogo', 'poster', 'thumbnailVtt']) if (value[key]) url(value[key], `${path}.${key}`);
  if (value.metadata !== undefined && (!Array.isArray(value.metadata) || !value.metadata.every(v => typeof v === 'string'))) throw new Error(`${path}.metadata: usa una lista de textos.`);
  if (value.subtitles !== undefined) {
    if (!Array.isArray(value.subtitles)) throw new Error(`${path}.subtitles: se requiere una lista.`);
    for (const [i, sub] of value.subtitles.entries()) {
      if (!record(sub) || typeof sub.label !== 'string' || typeof sub.language !== 'string') throw new Error(`${path}.subtitles[${i}]: requiere src, label y language.`);
      url(sub.src, `${path}.subtitles[${i}].src`);
    }
  }
  if (value.thumbnails !== undefined) {
    if (!Array.isArray(value.thumbnails)) throw new Error(`${path}.thumbnails: se requiere una lista.`);
    for (const thumbnail of value.thumbnails) {
      if (!record(thumbnail) || typeof thumbnail.time !== 'number' || !Number.isFinite(thumbnail.time) || thumbnail.time < 0) throw new Error(`${path}.thumbnails: time debe ser un número positivo.`);
      url(thumbnail.src, `${path}.thumbnails.src`);
    }
  }
}
export function parseConfig(value: unknown): PlayerConfig & { source: Source; servers?: { label: string; source: Source }[] } {
  if (!record(value)) throw new Error('La configuración debe ser un objeto JSON.');
  const modern = value.source === undefined;
  if (modern && (!Array.isArray(value.servers) || !value.servers.length)) throw new Error('servers debe contener al menos un servidor.');
  for (const key of ['title', 'logo', 'poster']) if (value[key] !== undefined && typeof value[key] !== 'string') throw new Error(`${key}: se requiere texto.`);
  for (const key of ['logo', 'poster']) if (value[key]) url(value[key], key);
  for (const key of ['metadata', 'contentWarnings']) if (value[key] !== undefined && (!Array.isArray(value[key]) || !value[key].every(v => typeof v === 'string'))) throw new Error(`${key}: usa una lista de textos.`);
  if (value.year !== undefined && (!Number.isInteger(value.year) || Number(value.year) < 1888 || Number(value.year) > 9999)) throw new Error('year debe ser un año válido.');
  if (value.startTime !== undefined && (typeof value.startTime !== 'number' || !Number.isFinite(value.startTime) || value.startTime < 0)) throw new Error('startTime debe ser un número de segundos positivo.');
  const presentation = modern ? { title: value.title, titleLogo: value.logo, poster: value.poster, startTime: value.startTime, metadata: [...(value.year !== undefined ? [String(value.year)] : []), ...(value.metadata as string[] || []), ...(value.contentWarnings as string[] || [])] } : undefined;
  if (!modern) source(value.source, 'source');
  if (value.autoThumbnails !== undefined && typeof value.autoThumbnails !== 'boolean') throw new Error('autoThumbnails debe ser true o false.');
  if (value.aspect !== undefined && !['fit', 'fill', 'stretch', 'zoom'].includes(String(value.aspect))) throw new Error('aspect debe ser fit, fill, stretch o zoom.');
  if (value.kind !== undefined && !['movie', 'series'].includes(String(value.kind))) throw new Error('kind debe ser movie o series.');
  if (value.kind === 'movie' && (value.series !== undefined || value.episodes !== undefined)) throw new Error('Una película no admite navegación de episodios.');
  if (value.series !== undefined && (value.episodes !== undefined || value.episodeIndex !== undefined)) throw new Error('Usa series para la navegación; no mezcles el formato anterior.');
  if (value.series !== undefined) {
    if (!record(value.series)) throw new Error('series debe ser un objeto.');
    if (value.series.previous !== undefined) source(value.series.previous, 'series.previous');
    if (value.series.next !== undefined) source(value.series.next, 'series.next');
    if (value.series.episodes !== undefined) {
      if (!Array.isArray(value.series.episodes) || !value.series.episodes.length) throw new Error('series.episodes debe contener episodios.');
      value.series.episodes.forEach((entry, i) => source(entry, `series.episodes[${i}]`));
    }
    if (value.series.index !== undefined && (!Number.isInteger(value.series.index) || Number(value.series.index) < 0 || !Array.isArray(value.series.episodes) || Number(value.series.index) >= value.series.episodes.length)) throw new Error('series.index no corresponde a un episodio.');
    if (value.series.episodes !== undefined && (value.series.previous !== undefined || value.series.next !== undefined)) throw new Error('Usa una lista de episodios o enlaces previous/next, no ambos.');
  }
  if (value.watchlist !== undefined && typeof value.watchlist !== 'boolean') throw new Error('watchlist debe ser true o false.');
  if (value.tv !== undefined && typeof value.tv !== 'boolean') throw new Error('tv debe ser true o false.');
  if (value.servers !== undefined) {
    if (!Array.isArray(value.servers)) throw new Error('servers debe ser una lista.');
    value.servers = value.servers.map((server, i) => {
      if (!record(server) || typeof server.label !== 'string') throw new Error(`servers[${i}]: requiere label y src.`);
      const playable = server.source ?? server;
      source(playable, `servers[${i}]`);
      return { ...server, source: { ...(playable as object), ...presentation } };
    });
    if (modern) value.source = (value.servers as {source: Source}[])[0].source;
  }
  if (value.episodes !== undefined) {
    if (!Array.isArray(value.episodes)) throw new Error('episodes debe ser una lista.');
    value.episodes.forEach((episode, i) => source(episode, `episodes[${i}]`));
  }
  if (value.episodeIndex !== undefined && (!Number.isInteger(value.episodeIndex) || Number(value.episodeIndex) < 0 || !Array.isArray(value.episodes) || Number(value.episodeIndex) >= value.episodes.length)) throw new Error('episodeIndex no corresponde a un episodio.');
  return { ...value, kind: value.kind ?? (value.series || value.episodes ? 'series' : 'movie') } as unknown as PlayerConfig & { source: Source; servers?: { label: string; source: Source }[] };
}
