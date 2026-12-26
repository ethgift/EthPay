/**
 * Read-only checks against the real public services the app uses (the
 * public source repository and public RPCs): `npm run test:live`. Nothing
 * is signed or sent. Not part of `npm run check`: they need the network,
 * and they depend on other people's servers.
 * @type {import('jest').Config}
 */
// babel-preset-expo comes with expo (not a direct dependency).
const preset = require.resolve('babel-preset-expo', { paths: [require.resolve('expo/package.json')] });

module.exports = {
  testEnvironment: 'node',
  testMatch: ['**/*.live.test.ts'],
  transform: { '\\.[jt]sx?$': ['babel-jest', { presets: [preset] }] },
  transformIgnorePatterns: ['/node_modules/(?!(@noble|@scure|viem|ox|abitype))'],
  moduleNameMapper: { '^@/(.*)$': '<rootDir>/src/$1' },
};
