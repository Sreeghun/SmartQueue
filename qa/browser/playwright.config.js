import { defineConfig } from '@playwright/test';
import { fileURLToPath } from 'node:url';

const host = '127.0.0.1';
const port = 3198;
const baseURL = `http://${host}:${port}`;
const webDirectory = process.env.SMARTQUEUE_WEB_DIRECTORY
  ?? fileURLToPath(new URL('../../apps/web', import.meta.url));

export default defineConfig({
  testDir: './tests',
  forbidOnly: Boolean(process.env.CI),
  use: {
    baseURL,
    channel: process.env.SMARTQUEUE_BROWSER_CHANNEL,
    trace: 'retain-on-failure',
  },
  webServer: {
    command: `npm run start -- --hostname ${host} --port ${port}`,
    cwd: webDirectory,
    url: baseURL,
    timeout: 60_000,
  },
});
