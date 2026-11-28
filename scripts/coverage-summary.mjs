// Prints a Markdown table of coverage per workspace package, read from Vitest's
// json-summary reports (written by `pnpm test`). CI appends it to the job summary.
import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const rows = [];

for (const group of ['apps', 'packages']) {
  for (const name of (await readdir(path.join(root, group))).sort()) {
    const file = path.join(root, group, name, 'coverage', 'coverage-summary.json');
    let summary;
    try {
      summary = JSON.parse(await readFile(file, 'utf8'));
    } catch (error) {
      if (error instanceof Error && 'code' in error && error.code === 'ENOENT') continue;
      throw error;
    }
    const { lines, branches, functions, statements } = summary.total;
    rows.push(
      `| ${group}/${name} | ${lines.pct}% | ${branches.pct}% | ${functions.pct}% | ${statements.pct}% |`,
    );
  }
}

if (rows.length === 0) {
  console.error('No coverage-summary.json found. Run `pnpm test` first.');
  process.exit(1);
}

console.log(
  [
    '### Unit test coverage',
    '',
    '| Package | Lines | Branches | Functions | Statements |',
    '| --- | ---: | ---: | ---: | ---: |',
    ...rows,
  ].join('\n'),
);
