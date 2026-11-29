// @ts-check
/**
 * Prints the median score per page and category of the last Lighthouse CI runs, as a Markdown
 * table (`pnpm --filter @safetyboard/e2e lighthouse:summary`; CI appends it to the job summary).
 */
const { readdirSync, readFileSync } = require('node:fs');
const path = require('node:path');

const CATEGORIES = ['performance', 'accessibility', 'best-practices', 'seo'];
const root = path.join(__dirname, '..', 'lighthouse-results');

/** @param {number[]} values */
const median = (values) => {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)] ?? Number.NaN;
};

/** @type {Map<string, Map<string, number[]>>} */
const scores = new Map();
for (const group of readdirSync(root)) {
  for (const file of readdirSync(path.join(root, group)).filter((name) =>
    name.endsWith('.report.json'),
  )) {
    /** @type {{ requestedUrl: string, configSettings: { formFactor: string }, categories: Record<string, { score: number }> }} */
    const report = JSON.parse(readFileSync(path.join(root, group, file), 'utf8'));
    const key = `${new URL(report.requestedUrl).pathname} (${report.configSettings.formFactor})`;
    const perCategory = scores.get(key) ?? new Map();
    for (const category of CATEGORIES) {
      const score = report.categories[category]?.score;
      if (typeof score === 'number')
        perCategory.set(category, [...(perCategory.get(category) ?? []), score]);
    }
    scores.set(key, perCategory);
  }
}

const lines = [
  `| Page | ${CATEGORIES.join(' | ')} |`,
  `| --- | ${CATEGORIES.map(() => '---:').join(' | ')} |`,
  ...[...scores].map(
    ([page, perCategory]) =>
      `| ${page} | ${CATEGORIES.map((category) => String(Math.round(median(perCategory.get(category) ?? []) * 100))).join(' | ')} |`,
  ),
];
process.stdout.write(`${lines.join('\n')}\n`);
