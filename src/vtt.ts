import type { Thumbnail } from './player';
function stamp(value: string): number {
  const parts = value.split(':').map(Number);
  if (parts.length < 2 || parts.length > 3 || parts.some(p => !Number.isFinite(p) || p < 0)) throw new Error('Tiempo inválido en WebVTT.');
  return parts.reduce((total, part) => total * 60 + part, 0);
}
export function parseThumbnailVtt(text: string, baseUrl: string): Thumbnail[] {
  if (!text.replace(/^\uFEFF/, '').trimStart().startsWith('WEBVTT')) throw new Error('El archivo de miniaturas no es WebVTT.');
  const frames: Thumbnail[] = [];
  for (const block of text.replace(/\r/g, '').split(/\n\s*\n/)) {
    if (/^(NOTE|STYLE|REGION)(?:\s|$)/.test(block.trim())) continue;
    const lines = block.split('\n');
    const index = lines.findIndex(line => line.includes('-->'));
    if (index < 0) continue;
    const [start, rest] = lines[index].split('-->').map(v => v.trim());
    const end = rest.split(/\s/)[0];
    const image = lines[index + 1]?.trim();
    if (!image) continue;
    const parsed = new URL(image, baseUrl);
    if (!['http:', 'https:', 'blob:'].includes(parsed.protocol)) throw new Error('URL de imagen no permitida en WebVTT.');
    const crop = parsed.hash.match(/^#xywh=(?:pixel:)?(\d+),(\d+),(\d+),(\d+)$/);
    const frame: Thumbnail = { time: stamp(start), end: stamp(end), src: parsed.href.split('#')[0] };
    if (frame.end! <= frame.time) throw new Error('Intervalo inválido en WebVTT.');
    if (crop) { frame.xywh = crop.slice(1).map(Number) as [number, number, number, number]; if (frame.xywh[2] <= 0 || frame.xywh[3] <= 0) throw new Error('Tamaño de sprite inválido.'); }
    frames.push(frame);
  }
  return frames.sort((a, b) => a.time - b.time);
}

// Movi 0.4.1's external cue parser expects hours even though WebVTT permits MM:SS.
export function normalizeSubtitleVtt(text: string): string {
  return text.replace(/^\uFEFF/, '').replace(/\r/g, '').replace(/^(\d{2}:\d{2}(?::\d{2})?[.,]\d{3})(\s+-->\s+)(\d{2}:\d{2}(?::\d{2})?[.,]\d{3})/gm, (_, start: string, arrow: string, end: string) => `${start.split(':').length === 2 ? '00:' : ''}${start}${arrow}${end.split(':').length === 2 ? '00:' : ''}${end}`);
}
