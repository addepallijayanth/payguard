import { fileURLToPath, URL } from 'node:url';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

/**
 * In development the SPA talks to the API gateway through this dev-server proxy, so the browser
 * only ever sees one origin (no CORS, and the STOMP WebSocket lives at ws://localhost:5173/ws).
 * In the container the same job is done by nginx (see nginx/default.conf.template).
 *
 * Override the gateway with PAYGUARD_GATEWAY_URL, e.g. `PAYGUARD_GATEWAY_URL=http://localhost:9080 npm run dev`.
 */
const gateway = process.env.PAYGUARD_GATEWAY_URL ?? 'http://localhost:8080';
const gatewayWs = gateway.replace(/^http/, 'ws');

const proxy = {
  '/api': { target: gateway, changeOrigin: true },
  '/ws': { target: gatewayWs, ws: true, changeOrigin: true },
};

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
  server: {
    // Keycloak redirect URIs are port specific, so never silently move to another port.
    port: 5173,
    strictPort: true,
    proxy,
  },
  preview: {
    port: 5173,
    strictPort: true,
    proxy,
  },
  build: {
    chunkSizeWarningLimit: 900,
  },
});
