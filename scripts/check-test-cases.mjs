//npm run qa:test-cases 

import fs from 'node:fs';
import path from 'node:path';

const rootDir = process.cwd();
const targetArg = process.argv.find((arg) => arg.startsWith('--path='));
const targetPath = targetArg ? targetArg.split('=')[1] : '.';
const absoluteRoot = path.resolve(rootDir, targetPath);

const testFilePatterns = [
  '*.spec.ts',
  '*.spec.js',
  '*.spec.mjs',
  '*.spec.cjs',
  '*.test.ts',
  '*.test.js',
  '*.test.mjs',
  '*.test.cjs'
];

function listFiles(dir, files = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      listFiles(fullPath, files);
      continue;
    }

    const name = entry.name;
    if (testFilePatterns.some((pattern) => {
      const regex = new RegExp(`^${pattern.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\\\*/g, '.*')}$`);
      return regex.test(name);
    })) {
      files.push(fullPath);
    }
  }
  return files;
}

function collectNames(content, patterns) {
  const names = [];

  for (const { regex, group = 1 } of patterns) {
    let match;
    while ((match = regex.exec(content)) !== null) {
      const value = match[group]?.trim();
      if (value) names.push(value);
    }
  }

  return [...new Set(names)];
}

function getTestNames(content) {
  return collectNames(content, [
    // Parameterized tests: it.each([...])('name', ...), test.each([...])('name', ...)
    // The declaration is counted once; runtime cases are not expanded by this source scan.
    {
      regex: /\b(?:it|test)\.each(?:<[^>\n]+>)?\s*\([\s\S]*?\)\s*\(\s*(['"`])([\s\S]*?)\1/g,
      group: 2
    },
    // Regular tests: it('name', ...), test("name", ...)
    {
      regex: /\b(?:it|test)\s*\(\s*(['"`])([\s\S]*?)\1/g,
      group: 2
    }
  ]);
}

function getSuiteNames(content) {
  return collectNames(content, [
    {
      regex: /\bdescribe(?:\.each)?(?:<[^>\n]+>)?\s*\(\s*(['"`])([\s\S]*?)\1/g,
      group: 2
    }
  ]);
}

function main() {
  if (!fs.existsSync(absoluteRoot)) {
    console.error(`Path not found: ${absoluteRoot}`);
    process.exit(1);
  }

  const files = listFiles(absoluteRoot).sort();

  if (files.length === 0) {
    console.log(`No test files found under ${absoluteRoot}`);
    process.exit(0);
  }

  const report = files.map((file) => {
    const content = fs.readFileSync(file, 'utf8');
    const suites = getSuiteNames(content);
    const cases = getTestNames(content);
    return {
      file: path.relative(rootDir, file),
      suites,
      cases
    };
  });

  const totalSuites = report.reduce((sum, item) => sum + item.suites.length, 0);
  const totalCases = report.reduce((sum, item) => sum + item.cases.length, 0);

  console.log(`Found ${files.length} test file(s), ${totalSuites} suite(s) and ${totalCases} test case declaration(s).\n`);

  for (const item of report) {
    console.log(`- ${item.file}`);
    for (const name of item.suites) console.log(`  [suite] ${name}`);
    if (item.cases.length === 0) {
      console.log('  [no named test case declaration found]');
      continue;
    }
    for (const name of item.cases) console.log(`  [test] ${name}`);
  }
}

main();
