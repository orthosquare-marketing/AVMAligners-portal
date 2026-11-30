import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// One app behind one origin. In development the API runs on 4000 and serves
// the same paths it will serve in production, so there is nothing that works
// here and breaks there.
export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    proxy: { '/api': { target: process.env.API_URL || 'http://localhost:4000', changeOrigin: true } },
  },
  build: { outDir: 'dist', emptyOutDir: true },
});
