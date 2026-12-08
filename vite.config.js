import { defineConfig } from 'vite';

export default defineConfig({
  // Relative asset paths, so the build works from any folder or static host.
  base: './',
  test: {
    include: ['src/**/*.test.js'],
  },
});
