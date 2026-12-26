/** @type {import('jest').Config} */
module.exports = {
  preset: 'jest-expo',
  setupFiles: ['react-native-gesture-handler/jestSetup'],
  setupFilesAfterEnv: ['<rootDir>/jest.setup.ts'],
  // Resolves the web builds of Reanimated and Worklets under Jest.
  resolver: 'react-native-reanimated/jest/resolver',
  // @noble and @scure v2 ship ESM only, so Jest has to transform them too. So does standard-navigation, which the real
  // expo-router is built on (jest-expo's own list has it as well): needed by the tests that do not replace the router.
  transformIgnorePatterns: [
    '/node_modules/(?!(.pnpm|react-native|@react-native|@react-native-community|expo|@expo|@expo-google-fonts|react-navigation|@react-navigation|react-native-svg|react-native-reanimated|react-native-worklets|react-native-gesture-handler|@noble|@scure|viem|ox|abitype|standard-navigation))',
    '/node_modules/react-native-reanimated/plugin/',
    '/node_modules/@react-native/babel-preset/',
  ],
  // *.anvil.test.ts need the local chain: `npm run test:anvil`. *.live.test.ts need the network: `npm run test:live`.
  // docs/ holds the audit's proofs of concept, written against the code as it was then (docs/security/poc).
  testPathIgnorePatterns: ['/node_modules/', '<rootDir>/docs/', '<rootDir>/.claude/', '\\.anvil\\.test\\.ts$', '\\.live\\.test\\.ts$'],
};
