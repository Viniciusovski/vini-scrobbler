// @ts-check
/**
 * Jest configuration for the Angular client (src/).
 * The BFF (server/) keeps the dependency-free `node:test` runner: see `npm run test:api`.
 */
const { createCjsPreset } = require('jest-preset-angular/presets');
const { pathsToModuleNameMapper } = require('ts-jest');
const { compilerOptions } = require('./tsconfig.json');

/** @type {import('jest').Config} */
module.exports = {
  ...createCjsPreset({ tsconfig: '<rootDir>/tsconfig.jest.json' }),
  rootDir: __dirname,
  roots: ['<rootDir>/src'],
  setupFilesAfterEnv: ['<rootDir>/setup-jest.ts'],
  moduleNameMapper: pathsToModuleNameMapper(compilerOptions.paths, { prefix: '<rootDir>/' }),
  testMatch: ['<rootDir>/src/**/*.spec.ts'],
  // UI interaction tests (Testing Library + user-event) can be slow under coverage on busy machines.
  testTimeout: 20_000,
  clearMocks: true,
  restoreMocks: true,
  collectCoverageFrom: [
    'src/**/*.ts',
    '!src/**/*.spec.ts',
    '!src/testing/**',
    '!src/main.ts',
    '!src/environments/**',
    '!src/**/*.models.ts',
    '!src/**/*.routes.ts',
  ],
  coverageDirectory: '<rootDir>/coverage/web',
  coverageReporters: ['text-summary', 'html', 'lcov'],
  coverageThreshold: {
    global: { statements: 80, branches: 80, functions: 80, lines: 80 },
  },
};
