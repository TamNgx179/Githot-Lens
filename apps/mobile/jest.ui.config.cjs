module.exports = {
  preset: 'jest-expo',
  testTimeout: 15000,
  testMatch: ['**/src/**/tests/**/*.ui.spec.tsx'],
  transformIgnorePatterns: ['node_modules/(?!((jest-)?react-native|@react-native(-community)?/.*|expo(nent)?|expo-.*|@expo(nent)?/.*|@react-navigation/.*|react-native-paper|react-native-safe-area-context|react-native-svg|test-renderer)/)'],
};
