import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  root: 'client',
  plugins: [react()],
  server: {
    host: true,
    port: 5173,
    proxy: { '/api': 'http://localhost:3000' },
    // ignore editor/atomic-save temp files so the watcher never trips on them (Windows EBUSY)
    watch: { ignored: ['**/.*.tmpdir/**', '**/*.tmp', '**/.*.tmp'] }
  },
  build: { outDir: '../dist', emptyOutDir: true }
});
