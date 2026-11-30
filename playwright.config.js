import { defineConfig, devices } from '@playwright/test';

// Several worktrees may run tests at once, so each checkout gets its own
// server port, derived from its path (override with TEST_PORT).
function portForCheckout() {
  let h = 0;
  for (const c of process.cwd()) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return 8200 + (h % 700);
}
const PORT = Number(process.env.TEST_PORT) || portForCheckout();

export default defineConfig({
  testDir: 'tests',
  timeout: 60_000,
  workers: 2,
  use: {
    baseURL: `http://localhost:${PORT}/`,
    viewport: { width: 768, height: 672 },
  },
  projects: [
    // Everything, including the full story playthroughs (the only place they all run).
    { name: 'desktop', use: { ...devices['Desktop Chrome'], viewport: { width: 768, height: 672 } }, testIgnore: [/mobile\.spec\.js/, /iso(-maps|-void|-support|-sweep)?\.spec\.js/] },
    // Touch, layout, and audio unlock on a phone.
    { name: 'phone', use: { ...devices['Pixel 7'] }, testMatch: /(mobile|iso-perf)\.spec\.js/ },
    // Safari: the engine's focused tests (input, saves, scripts, the isometric
    // smoke tests), not the story again; and an iPhone profile for touch.
    { name: 'webkit', use: { ...devices['Desktop Safari'], viewport: { width: 768, height: 672 } }, testMatch: /(smoke|features|robustness|iso)\.spec\.js/ },
    { name: 'iphone', use: { ...devices['iPhone 13'] }, testMatch: /mobile\.spec\.js/ },
    // The isometric view: its own tests (every map renders, clicks land,
    // depth and outline), plus one pointer playthrough per act (the view is
    // remembered in localStorage, so every page starts in it).
    {
      name: 'iso',
      use: {
        ...devices['Desktop Chrome'],
        viewport: { width: 768, height: 672 },
        screenshot: 'only-on-failure',
        storageState: { cookies: [], origins: [{ origin: `http://localhost:${PORT}`, localStorage: [{ name: 'moonshine.view', value: 'iso' }] }] },
      },
      testMatch: /(opening|act[2-6]|iso|iso-maps|iso-void|iso-support|iso-sweep)\.spec\.js/,
      grep: [/isometric/, /pointer: (the whole opening|Act 2, the piano first|Act 3|Act 4|Act 5|Act 6)/],
    },
  ],
  webServer: {
    command: `node tests/serve.js ${PORT}`,
    url: `http://localhost:${PORT}/`,
    reuseExistingServer: false,
  },
});
