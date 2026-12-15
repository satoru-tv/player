import { defineConfig } from 'vite';
export default defineConfig({ build: { outDir: 'dist', lib: { entry: 'src/player.ts', formats: ['es'], fileName: 'player', cssFileName: 'player' }, rollupOptions: { external: id => id === 'hls.js' || id.startsWith('movi-player') } } });
