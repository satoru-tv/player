import { defineConfig } from 'vite';
export default defineConfig({ server: { allowedHosts: ['.preview.chatgpt.site'] }, build: { outDir: 'site' } });
