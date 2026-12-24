import { defineConfig } from 'vitest/config';
import path from 'node:path';

export default defineConfig({
  resolve: {
    alias: {
      '@bento/core-domain': path.resolve(__dirname, 'packages/core-domain/src/index.ts'),
      '@bento/test-support': path.resolve(__dirname, 'tests/support/index.ts')
    }
  },
  test: {
    environment: 'node',
    // O git da máquina não muda o resultado (no Windows, o do sistema liga o `core.autocrlf`).
    env: { GIT_CONFIG_NOSYSTEM: '1' },
    include: ['packages/**/*.spec.{ts,tsx}', 'tests/fitness/**/*.fitness.spec.ts'],
    exclude: ['**/node_modules/**', '**/dist/**', '**/out/**', 'tests/e2e/**']
  }
});
