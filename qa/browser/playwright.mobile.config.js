import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './mobile-tests',
  outputDir: '../../.m1-local/phase1-group-mobile-browser',
  globalSetup: './mobile-export-server.js',
  use: {
    baseURL: 'http://127.0.0.1:3197',
    channel: process.env.SMARTQUEUE_BROWSER_CHANNEL,
    viewport: { width: 390, height: 844 },
    reducedMotion: 'reduce',
    trace: 'retain-on-failure',
  },
});
