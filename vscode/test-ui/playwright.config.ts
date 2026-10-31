import { defineConfig } from '@playwright/test'

export default defineConfig({
  testDir: '.',
  testMatch: '*.spec.ts',
  fullyParallel: true,
  workers: 4,
  reporter: 'list',
  use: {
    channel: process.env.PLAYWRIGHT_CHANNEL || 'chrome',
    headless: true,
    viewport: { width: 360, height: 720 },
    screenshot: 'only-on-failure',
    trace: 'retain-on-failure'
  },
  projects: [{ name: 'agentide' }, { name: 'dark' }, { name: 'light' }, { name: 'high-contrast' }, { name: 'high-contrast-light' }],
  outputDir: '../test-results'
})
