import { defineConfig } from 'vitest/config';

export default defineConfig({
  // The sibling packages' sources (../concept-mcp, ../message-mcp,
  // ../design-mcp) import these too, and a per-package install gives the
  // siblings no node_modules of their own: resolved from this package's
  // instead, as tsconfig.json's `paths` does for the typecheck.
  resolve: {
    dedupe: ['zod', 'undici', 'pino', 'yaml', '@modelcontextprotocol/sdk'],
  },
  test: {
    environment: 'node',
    include: ['test/**/*.test.ts'],
    coverage: {
      provider: 'v8',
      include: ['src/**/*.ts'],
      exclude: ['src/main.ts', 'src/cli/**', 'src/reference/**'],
      thresholds: {
        // The registry and the error mapping are the two places a mistake is
        // felt by an agent rather than caught by a compiler.
        lines: 70,
        functions: 70,
        branches: 70,
        statements: 70,
      },
    },
  },
});
