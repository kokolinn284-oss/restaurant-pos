import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  root: 'client',
  plugins: [react()],
  server: {
    host: true,
    port: 5173,
    // A desktop app can shadow 127.0.0.1:<port> with a more specific bind than our 0.0.0.0,
    // in which case start dev with POS_API_TARGET=http://127.0.0.2:3000 (HANDOFF §2).
    proxy: { '/api': process.env.POS_API_TARGET || 'http://localhost:3000' },
    // ignore editor/atomic-save temp files so the watcher never trips on them (Windows EBUSY)
    watch: { ignored: ['**/.*.tmpdir/**', '**/*.tmp', '**/.*.tmp'] }
  },
  build: {
    outDir: '../dist',
    emptyOutDir: true,
    rollupOptions: {
      output: {
        manualChunks: {
          vendor: ['react', 'react-dom']
        }
      }
    }
  }
});
