// https://docs.expo.dev/guides/using-eslint/
const { defineConfig } = require('eslint/config');
const expoConfig = require('eslint-config-expo/flat');

const names = (list) => Object.fromEntries(list.split(' ').map((n) => [n, 'readonly']));

module.exports = defineConfig([
  expoConfig,
  {
    // docs/ holds the audit's proofs of concept, written against the code as it was then (docs/security/poc).
    ignores: ['dist/*', 'docs/**', 'site/dist*/**'],
  },
  {
    // The website (site/): pages for browsers, a build and tests for Node.
    files: ['site/src/**/*.js'],
    languageOptions: { globals: names('window document navigator location URL Event TextEncoder setTimeout WeakMap') },
  },
  {
    files: ['site/build.mjs', 'site/__tests__/**/*.js'],
    languageOptions: { globals: names('process __dirname structuredClone console describe it expect beforeAll afterAll jest') },
  },
  {
    // The app prices fees with src/wallet/feeQuote.ts (guardedQuote), never with one RPC's word (audit M12).
    files: ['src/**/*.{ts,tsx}'],
    ignores: ['src/**/__tests__/**', 'src/test/**'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          paths: [
            {
              name: '@/core/chain/fees',
              importNames: ['quoteFee'],
              message: 'Use guardedQuote from @/wallet/feeQuote: it takes the lower of two RPCs and caps the tip (audit M12).',
            },
          ],
        },
      ],
    },
  },
]);
