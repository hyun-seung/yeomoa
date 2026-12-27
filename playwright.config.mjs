import { defineConfig } from '@playwright/test';

const baseURL = process.env.YEOMOA_TEST_URL;
const gateway = process.env.YEOMOA_TEST_GATEWAY === '1';
const loopback = gateway ? /^https:\/\/127\.0\.0\.1:\d+$/ : /^http:\/\/127\.0\.0\.1:\d+$/;
if (!loopback.test(baseURL ?? '')) {
  throw new Error('Run npm run test:browser or npm run test:gateway to create the isolated application.');
}

export default defineConfig({
  testDir: gateway ? './tests/gateway' : './tests/browser',
  forbidOnly: true,
  workers: 1,
  reporter: process.env.GITHUB_ACTIONS === 'true' ? [['list'], ['github']] : 'list',
  use: { baseURL, locale: 'ko-KR', serviceWorkers: 'block', ignoreHTTPSErrors: gateway },
  projects: [
    { name: 'desktop', use: { viewport: { width: 1440, height: 900 } } },
    { name: 'mobile', use: { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true } }
  ]
});
