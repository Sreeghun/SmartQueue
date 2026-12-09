import { defineConfig } from '@playwright/test';
import { fileURLToPath } from 'node:url';

const host = '127.0.0.1';
const port = 3198;
const baseURL = `http://${host}:${port}`;
const galleryUi = process.env.SMARTQUEUE_TEST_GALLERY_UI === '1';
const purgeUi = process.env.SMARTQUEUE_TEST_PURGE_UI === '1';
const professionalUi = process.env.SMARTQUEUE_TEST_PROFESSIONAL_UI === '1';
const ratingUi = process.env.SMARTQUEUE_TEST_RATING_MODERATION_UI === '1';
const webDirectory = process.env.SMARTQUEUE_WEB_DIRECTORY
  ?? fileURLToPath(new URL('../../apps/web', import.meta.url));

export default defineConfig({
  testDir: './tests',
  forbidOnly: Boolean(process.env.CI),
  use: {
    baseURL,
    channel: process.env.SMARTQUEUE_BROWSER_CHANNEL,
    trace: 'retain-on-failure',
    ...(process.env.SMARTQUEUE_ACTUAL_SHIFT === '1' && process.env.SMARTQUEUE_SHIFT_VISIBLE === '1'
      ? { launchOptions: { slowMo: 1100 } } : {}),
  },
  webServer: {
    command: `npm run ${galleryUi || purgeUi || professionalUi || ratingUi ? "dev" : "start"} -- --hostname ${host} --port ${port}${ratingUi ? " --webpack" : ""}`,
    env: {
      ...(galleryUi ? { NEXT_PUBLIC_SMARTQUEUE_ENABLE_TEST_MEDIA_GALLERY: "true" } : {}),
      ...(purgeUi ? { NEXT_PUBLIC_SMARTQUEUE_ENABLE_TEST_MEDIA_PURGE: "true" } : {}),
      ...(ratingUi ? { NEXT_PUBLIC_SMARTQUEUE_ENABLE_RATING_MODERATION_TEST: "true" } : {}),
      ...(professionalUi ? { NEXT_PUBLIC_SMARTQUEUE_ENABLE_TEST_PROFESSIONAL_VERIFICATION: "true" } : {}),
    },
    cwd: webDirectory,
    url: baseURL,
    timeout: 60_000,
  },
});
