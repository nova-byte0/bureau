import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    // Everything worth testing so far is pure logic or touches the filesystem.
    // A DOM environment would mean pulling in jsdom for nothing.
    environment: 'node',
    include: ['src/**/*.test.ts'],
  },
})
