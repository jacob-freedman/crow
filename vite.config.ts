import { defineConfig } from 'vite';

/** Two pages: the daily game, and the same game with every day open for testing. */
export default defineConfig({
  build: { rolldownOptions: { input: ['index.html', 'unlimited/index.html'] } },
});
