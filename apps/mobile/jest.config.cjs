module.exports = {
  preset: 'ts-jest', testEnvironment: 'node', testMatch: ['**/src/**/tests/**/*.spec.ts'],
  transform: { '^.+\\.tsx?$': ['ts-jest', { tsconfig: { target: 'ES2022', module: 'commonjs', strict: true, esModuleInterop: true, resolveJsonModule: true, types: ['jest', 'node'] } }] },
};
