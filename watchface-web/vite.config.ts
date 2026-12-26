import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// 纯静态 SPA：无后端、无外部 API 依赖，可直接部署到任意静态托管。
export default defineConfig({
  plugins: [react()],
  base: './',
  server: {
    host: '127.0.0.1',
    port: 5173,
  },
  preview: {
    host: '127.0.0.1',
    port: 4173,
  },
});
