import { loadWasmModuleNew, ThumbnailBindings, ThumbnailHttpSource } from 'movi-player/demuxer';

// This worker owns its HTTP cursor, FFmpeg memory and software decoder. It never
// touches the playing element or allocates a competing hardware VideoDecoder.
let source: ThumbnailHttpSource;
let bindings: ThumbnailBindings;
let initialized: Promise<void> | undefined;
self.onmessage = async (event: MessageEvent<{ id: number; url: string; time: number }>) => {
  const { id, url, time } = event.data;
  let blob: Blob | null = null;
  try {
    initialized ||= (async () => {
      source = new ThumbnailHttpSource(url);
      const size = await source.getSize();
      const module = await loadWasmModuleNew();
      bindings = new ThumbnailBindings(module);
      bindings.setDataSource({ read: async (offset, length) => new Uint8Array(await source.read(offset, length)), getSize: () => source.getSize() });
      if (!await bindings.create(size) || !await bindings.open()) throw new Error('Preview source unavailable');
    })();
    await initialized;
    if (await bindings.readKeyframe(time) > 0) {
      const info = bindings.getStreamInfo();
      const width = 240, height = Math.max(1, Math.round(width * (info?.height || 9) / (info?.width || 16)));
      const rgba = bindings.decodeCurrentPacket(width, height);
      if (rgba) {
        const canvas = new OffscreenCanvas(width, height);
        canvas.getContext('2d')!.putImageData(new ImageData(new Uint8ClampedArray(rgba), width, height), 0, 0);
        blob = await canvas.convertToBlob({ type: 'image/jpeg', quality: .7 });
      }
    }
  } catch { /* Preview failures are isolated from playback. */ }
  finally { bindings?.clearBuffer(); source?.stopFill(); }
  self.postMessage({ id, blob });
};
