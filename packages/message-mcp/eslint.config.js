// @ts-check
import js from '@eslint/js';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  {
    // Build and tool config files are not part of the TypeScript project, so the
    // type-aware rules cannot run over them. They are configuration, not product
    // code — exclude them rather than contorting the setup to lint them.
    ignores: [
      'dist/**',
      'node_modules/**',
      'coverage/**',
      'eslint.config.js',
      'vitest.config.ts',
    ],
  },

  js.configs.recommended,
  ...tseslint.configs.recommendedTypeChecked,

  {
    files: ['src/**/*.ts', 'test/**/*.ts', 'scripts/**/*.ts'],
    languageOptions: {
      parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname },
    },
    rules: {
      /**
       * The stdio transport owns stdout. A stray console.log corrupts the MCP
       * frame stream, and the failure mode — the client silently dropping the
       * connection — is miserable to debug. All logging goes through pino to
       * stderr.
       */
      'no-console': 'error',

      '@typescript-eslint/no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_' },
      ],
      '@typescript-eslint/no-explicit-any': 'error',
      '@typescript-eslint/consistent-type-imports': [
        'error',
        { prefer: 'type-imports', fixStyle: 'inline-type-imports' },
      ],
      '@typescript-eslint/no-floating-promises': 'error',
      '@typescript-eslint/no-misused-promises': 'error',

      /**
       * Off deliberately. Tool `execute` methods and the FetchLike stubs must be
       * async to satisfy their interfaces, whether or not a given implementation
       * happens to await something. The rule flags interface conformance as a
       * defect, which it is not.
       */
      '@typescript-eslint/require-await': 'off',
    },
  },

  {
    // main.ts and the CLI write to stderr/stdout deliberately — before a logger
    // exists, or as their entire purpose.
    files: ['src/main.ts', 'src/cli/**/*.ts'],
    rules: { 'no-console': 'off' },
  },

  {
    // The live checks (scripts/) print their results by design, and the
    // owner's setup is plain Node, outside the TypeScript project.
    files: ['scripts/**/*.ts', 'scripts/**/*.mjs'],
    rules: { 'no-console': 'off' },
  },
  {
    files: ['scripts/**/*.mjs'],
    ...tseslint.configs.disableTypeChecked,
    languageOptions: { globals: { process: 'readonly', fetch: 'readonly', URL: 'readonly' } },
  },

  {
    files: ['test/**/*.ts'],
    rules: {
      '@typescript-eslint/no-non-null-assertion': 'off',
      '@typescript-eslint/no-unsafe-assignment': 'off',
      '@typescript-eslint/no-unsafe-member-access': 'off',
    },
  },
);
