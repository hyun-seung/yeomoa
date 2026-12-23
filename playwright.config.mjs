import { defineConfig } from '@playwright/test';

const baseURL = process.env.YEOMOA_TEST_URL;
if (!/^http:\/\/127\.0\.0\.1:\d+$/.test(baseURL ?? '')) {
  throw new Error('Run npm run test:browser to create the isolated application.');
}

export default defineConfig({
  testDir: './tests/browser',
  forbidOnly: true,
  workers: 1,
  reporter: process.env.GITHUB_ACTIONS === 'true' ? [['list'], ['github']] : 'list',
  use: { baseURL, locale: 'ko-KR', serviceWorkers: 'block' },
  projects: [
    { name: 'desktop', use: { viewport: { width: 1440, height: 900 } } },
    { name: 'mobile', use: { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true } }
  ]
});
