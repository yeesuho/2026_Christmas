import { mkdirSync, writeFileSync } from 'node:fs';
import { defineConfig } from 'vitest/config';
import { rapierWasm } from './tools/vite-rapier.ts';
import { versions } from './tools/vite-versions.ts';

/** Dev server only: the test harness posts canvas pictures here and they land in docs/captures. */
const capture = {
  name: 'capture',
  apply: 'serve' as const,
  configureServer(s: {
    middlewares: { use(p: string, h: (q: import('node:http').IncomingMessage, r: import('node:http').ServerResponse) => void): void };
  }): void {
    s.middlewares.use('/__capture/', (q, r) => {
      const name = (q.url ?? '').replace(/^\//, '');
      if (q.method !== 'POST' || !/^[a-z0-9-]+\.jpg$/.test(name)) {
        r.statusCode = 400;
        r.end();
        return;
      }
      const parts: Buffer[] = [];
      q.on('data', (c: Buffer) => parts.push(c));
      q.on('end', () => {
        const dir = name.startsWith('tmp-') ? 'docs/.tmp' : 'docs/captures';
        mkdirSync(dir, { recursive: true });
        writeFileSync(`${dir}/${name}`, Buffer.concat(parts));
        r.end('ok');
      });
    });
  },
};

export default defineConfig({
  base: './',
  plugins: [capture, rapierWasm, versions],
  build: {
    target: 'es2022',
    assetsInlineLimit: 0,
    chunkSizeWarningLimit: 2600,
    rollupOptions: {
      output: {
        manualChunks(id: string) {
          if (id.includes('rapier')) return 'physics';
          if (id.includes('node_modules/three')) return 'three';
          if (id.includes('gsap')) return 'gsap';
          return undefined;
        },
      },
    },
  },
  server: { port: 5188, strictPort: true, host: '127.0.0.1' },
  preview: { port: 5189, strictPort: true, host: '127.0.0.1' },
  test: { environment: 'node', include: ['tests/**/*.test.ts'] },
});
