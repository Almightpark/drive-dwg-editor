import { defineConfig } from 'vitest/config';

// BASE_PATH lets GitHub Pages builds use e.g. "/drive-dwg-editor/"; './' works on any static host.
export default defineConfig({
  base: process.env.BASE_PATH || './',
  build: { outDir: 'dist', chunkSizeWarningLimit: 2000 },
  test: { include: ['tests/**/*.test.ts'] },
});
