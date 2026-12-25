import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

function assertFourShardUiGate(workflowText, nextStepMarker) {
  const gate = workflowText.split('- name: Engineering gates')[1].split(nextStepMarker)[0];
  assert.match(gate, /foreach \(\$shard in 1\.\.4\)/);
  assert.match(gate, /npm\.cmd run test:ui -- --shard="\$shard\/4"/);
  assert.match(gate, /--output="test-results\/shard-\$shard"/);
  assert.match(gate, /if \(\$LASTEXITCODE -ne 0\) \{ throw "Gate failed test:ui shard \$shard" \}/);
  assert.doesNotMatch(gate, /--grep|--last-failed|--retries/);
}

test('candidate and 2.0 QA workflows renew the UI browser across every shard and enforce signed vs QA boundaries', () => {
  const candidateWorkflow = fs.readFileSync(
    new URL('../../.github/workflows/publisher-candidate.yml', import.meta.url),
    'utf8',
  );
  const stableWorkflow = fs.readFileSync(
    new URL('../../.github/workflows/publisher-stable.yml', import.meta.url),
    'utf8',
  );
  const qaWorkflow = fs.readFileSync(
    new URL('../../.github/workflows/youtube-release2-qa.yml', import.meta.url),
    'utf8',
  );

  assertFourShardUiGate(candidateWorkflow, '- name: Build version-bound');
  assertFourShardUiGate(qaWorkflow, '- name: Build and verify unsigned 2.0 QA installer');

  // Signed 1.0 workflows must block manual dispatch outside approved 1.0 ref before entering publish environments
  assert.match(
    candidateWorkflow,
    /candidate:\r?\n\s+if:\s+github\.ref == 'refs\/heads\/codex\/publisher-online-updates'/,
  );
  assert.match(
    stableWorkflow,
    /promote:\r?\n\s+if:\s+github\.ref == 'refs\/heads\/codex\/publisher-online-updates'/,
  );
  // verified_run must bind run_attempt and exclude workflow YAML and test-input doc folders
  assert.match(candidateWorkflow, /attempts\/\$\{attempt\}\/jobs/);
  assert.match(candidateWorkflow, /integration\|migration\|evidence/);

  // 2.0 QA workflow must never attach publish environments or call release-publish.mjs
  assert.doesNotMatch(qaWorkflow, /environment:\s*publisher-/);
  assert.doesNotMatch(qaWorkflow, /release-publish\.mjs/);
});
