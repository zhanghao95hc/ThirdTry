import { defineConfig } from 'vite';

export default defineConfig({
  // Electron loads dist/index.html using file://, including inside app.asar.
  base: './',
  server: {
    // Electron packaging replaces/locks these trees; they are not app sources.
    watch: { ignored: ['**/release/**', '**/output/**'] }
  }
});
