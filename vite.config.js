import { defineConfig } from 'vite';

// Sandboxed frames (such as hosted previews) give the page a `null` origin, and
// the browser then blocks <script type="module" crossorigin> files. The app is
// one self-contained bundle, so the build ships it as a plain deferred script.
const classicScript = {
  name: 'classic-script',
  apply: 'build',
  transformIndexHtml: {
    order: 'post',
    handler: (html) => html
      .replace(/<script type="module" crossorigin src="([^"]+)"><\/script>/g, '<script defer src="$1"></script>')
      .replace(/(<link rel="stylesheet") crossorigin/g, '$1'),
  },
};

export default defineConfig({
  // Relative asset paths, so the build works from any folder or static host.
  base: './',
  plugins: [classicScript],
  build: {
    modulePreload: false,
    cssCodeSplit: false,      // keep CSS a separate file, applied before the script runs
    rolldownOptions: { output: { format: 'iife' } },
  },
  test: {
    include: ['src/**/*.test.js'],
  },
});
