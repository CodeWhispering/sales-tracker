import { defineConfig } from 'vite';

// Em desenvolvimento e no preview, /api vai para a API (porta 3039).
const proxy = { '/api': { target: 'http://127.0.0.1:3039', changeOrigin: false } };

export default defineConfig({ server: { proxy }, preview: { proxy } });
