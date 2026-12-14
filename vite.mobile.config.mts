import { defineConfig, Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import fs from 'fs';
import path from 'path';

const pkg = JSON.parse(fs.readFileSync(path.resolve(__dirname, 'package.json'), 'utf8')) as {
  version?: string;
};
const appVersion = pkg.version || '1.0.1';
const buildId = new Date().toISOString();

function emitVersionJsonPlugin(): Plugin {
  return {
    name: 'emit-mobile-version-json',
    writeBundle(options) {
      const outDir = options.dir || path.resolve(__dirname, 'dist-mobile');
      fs.writeFileSync(
        path.join(outDir, 'version.json'),
        JSON.stringify({ version: appVersion, buildId }, null, 2) + '\n',
        'utf8'
      );
    }
  };
}

export default defineConfig({
  root: path.resolve(__dirname, 'src/mobile'),
  publicDir: path.resolve(__dirname, 'public-mobile'),
  plugins: [react(), emitVersionJsonPlugin()],
  base: '/meeting-pulse/',
  define: {
    __MOBILE_APP_VERSION__: JSON.stringify(appVersion),
    __MOBILE_BUILD_ID__: JSON.stringify(buildId)
  },
  build: {
    outDir: path.resolve(__dirname, 'dist-mobile'),
    emptyOutDir: true
  }
});
