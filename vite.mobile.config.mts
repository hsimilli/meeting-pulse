import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import path from 'path';

export default defineConfig({
  root: path.resolve(__dirname, 'src/mobile'),
  publicDir: path.resolve(__dirname, 'public-mobile'),
  plugins: [react()],
  base: '/meeting-pulse/',
  build: {
    outDir: path.resolve(__dirname, 'dist-mobile'),
    emptyOutDir: true
  }
});
