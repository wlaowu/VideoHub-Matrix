// Inject the locked axe build only into the test browser. No product bundle changes.
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';

const requireServer = createRequire(new URL('../../server/package.json', import.meta.url));
const source = readFileSync(requireServer.resolve('axe-core/axe.min.js'), 'utf8');

export function accessibilityChecks(output) {
  const reports = [];
  return async function audit(page, scene) {
    if (!(await page.evaluate(() => !!window.axe))) await page.evaluate(source);
    const result = await page.evaluate(async () => {
      await document.fonts.ready;
      const { testEngine, violations, incomplete } = await window.axe.run(document, {
        runOnly: {
          type: 'tag',
          values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice'],
        },
        resultTypes: ['violations', 'incomplete'],
      });
      const describe = (entry) => ({
        rule: entry.id,
        elements: entry.nodes.map(({ target, failureSummary }) => ({ target, failureSummary })),
      });
      return {
        version: testEngine.version,
        violations: violations.map(describe),
        manual: incomplete.map(describe),
      };
    });
    reports.push({ scene, ...result });
    writeFileSync(join(output, 'accessibility.json'), JSON.stringify(reports, null, 2) + '\n');
    assert.deepEqual(result.violations, [], scene + ' 检查失败，详见 accessibility.json');
  };
}
