/// <reference types="vitest/config" />
import { readFileSync } from 'node:fs';
import { defineConfig } from 'vite';

/**
 * Served by the API at /admin/ (same origin), so the web refresh cookie and exact-origin login work.
 * Local dev: the auth API only accepts HTTPS web origins, so run the dev server over HTTPS with a
 * local certificate (ADMIN_DEV_CERT/ADMIN_DEV_KEY) and add https://localhost:5173 to WEB_ORIGINS.
 */
export default defineConfig(() => {
  const cert = process.env.ADMIN_DEV_CERT, key = process.env.ADMIN_DEV_KEY;
  return {
    base: '/admin/',
    build: { outDir: 'dist', emptyOutDir: true, sourcemap: false, modulePreload: { polyfill: false } },
    server: {
      port: 5173, strictPort: true,
      ...(cert && key ? { https: { cert: readFileSync(cert), key: readFileSync(key) } } : {}),
      proxy: { '/v1': { target: process.env.ADMIN_API_PROXY || 'http://127.0.0.1:3000', changeOrigin: false } },
    },
    test: { environment: 'node', include: ['src/**/*.test.ts'] },
  };
});
