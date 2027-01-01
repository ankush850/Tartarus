import assert from 'node:assert/strict';
import test from 'node:test';

import {
  buildArtifactUrl,
  collectDownloadableFiles,
  extractFlags,
  formatBytes,
  formatDuration,
  formatRelativeExpiry,
  getAnalyzerStatus,
  prepareToolResults,
  summarizeVerdict,
  tokenizeLineWithFlags,
  truncateHash,
} from './resultHelpers.js';

test('getAnalyzerStatus preserves all five analyzer states and falls back safely', () => {
  for (const state of ['found', 'nothing', 'error', 'timeout', 'skipped']) {
    assert.equal(getAnalyzerStatus({ status: 'ok', output: { analyzer_status: state } }), state);
  }
  assert.equal(getAnalyzerStatus({ status: 'skipped', output: {} }), 'skipped');
  assert.equal(getAnalyzerStatus({ status: 'error', summary: 'zsteg timed out', output: {} }), 'timeout');
  assert.equal(getAnalyzerStatus({ status: 'error', summary: 'exit code 1', output: {} }), 'error');
  assert.equal(
    getAnalyzerStatus({
      status: 'ok',
      output: { meta: { highlights: [{ kind: 'flag', value: 'CTF{test}' }] } },
    }),
    'found',
  );
  assert.equal(getAnalyzerStatus({ status: 'ok', output: {} }), 'nothing');
});

test('extractFlags merges structured highlights with fallback regex and ranks high confidence first', () => {
  const result = {
    tool: 'strings',
    summary: 'Flag found: TARTARUS{abc_123}',
    output: {
      text: 'noise\nxx{?!}\nTARTARUS{abc_123}\nFLAG{second_flag_here}',
      meta: {
        highlights: [
          { kind: 'flag', value: 'xx{?!}', confidence: 'low', source: 'ascii', line: 2 },
          {
            kind: 'flag',
            value: 'TARTARUS{abc_123}',
            confidence: 'high',
            source: 'ascii',
            line: 3,
          },
        ],
      },
    },
  };

  const flags = extractFlags(result);
  assert.equal(flags[0].value, 'TARTARUS{abc_123}');
  assert.equal(flags[0].confidence, 'high');
  assert.equal(flags[0].line, 3);
  assert.ok(flags.some((f) => f.value === 'FLAG{second_flag_here}'));
  assert.ok(flags.some((f) => f.value === 'xx{?!}' && f.confidence === 'low'));
});

test('tokenizeLineWithFlags highlights repeated matches without losing text', () => {
  const tokens = tokenizeLineWithFlags(
    'prefix TARTARUS{one} mid <script> TARTARUS{one} end',
    ['TARTARUS{one}'],
  );
  assert.deepEqual(tokens, [
    { text: 'prefix ', isFlag: false },
    { text: 'TARTARUS{one}', isFlag: true },
    { text: ' mid <script> ', isFlag: false },
    { text: 'TARTARUS{one}', isFlag: true },
    { text: ' end', isFlag: false },
  ]);
});

test('prepareToolResults and summarizeVerdict handle 0 tools and 20 tools cleanly', () => {
  const emptyVerdict = summarizeVerdict({ status: 'done' }, prepareToolResults([]));
  assert.equal(emptyVerdict.overallState, 'empty');
  assert.equal(emptyVerdict.total, 0);

  const rawTwenty = Array.from({ length: 20 }, (_, i) => ({
    tool: `probe_${i}`,
    status: i === 19 ? 'ok' : i === 5 ? 'skipped' : 'ok',
    summary: i === 19 ? 'Found TARTARUS{last_one}' : `Probe ${i}`,
    output: {
      analyzer_status: i === 19 ? 'found' : i === 5 ? 'skipped' : i === 2 ? 'timeout' : 'nothing',
      text: i === 19 ? 'hit: TARTARUS{last_one}' : '',
    },
    files: i === 19 ? ['probe_19/out.txt'] : [],
    duration_ms: i * 100,
  }));

  const prepared = prepareToolResults(rawTwenty);
  assert.equal(prepared.length, 20);
  assert.equal(prepared[0].result.tool, 'probe_19');
  assert.equal(prepared[0].state, 'found');
  assert.equal(prepared[1].state, 'timeout');
  assert.equal(prepared.at(-1).state, 'skipped');

  const verdict = summarizeVerdict({ status: 'done' }, prepared);
  assert.equal(verdict.overallState, 'captured');
  assert.equal(verdict.primaryFlag.value, 'TARTARUS{last_one}');
  assert.equal(verdict.counts.found, 1);
  assert.equal(verdict.counts.timeout, 1);
  assert.equal(verdict.counts.skipped, 1);

  const files = collectDownloadableFiles('sub/1', prepared);
  assert.equal(files.length, 1);
  assert.equal(files[0].href, '/api/submissions/sub%2F1/files/probe_19/out.txt');
});

test('buildArtifactUrl rejects traversal and absolute paths', () => {
  assert.equal(buildArtifactUrl('abc', '../secret.txt'), null);
  assert.equal(buildArtifactUrl('abc', '/etc/passwd'), null);
  assert.equal(buildArtifactUrl('abc', 'dir\\file.bin'), '/api/submissions/abc/files/dir/file.bin');
  assert.equal(buildArtifactUrl('abc', 'a/b c.txt'), '/api/submissions/abc/files/a/b%20c.txt');
});

test('formatting helpers format bytes, duration, hash, and expiry accurately', () => {
  assert.equal(formatBytes(512), '512 B');
  assert.equal(formatBytes(456858), '446 KB');
  assert.equal(formatBytes(2.5 * 1024 * 1024), '2.5 MB');
  assert.equal(formatDuration(0), '0 ms');
  assert.equal(formatDuration(318), '318 ms');
  assert.equal(formatDuration(1912), '1.9 s');
  assert.equal(
    truncateHash('565a7b56c4f8a1e2d3b4c5d6e7f8091a2b3c4d5e6f708192a3b4c5d6e75ba0cc'),
    '565a7b56…5ba0cc',
  );
  const base = Date.UTC(2026, 11, 31, 10, 0, 0);
  assert.equal(
    formatRelativeExpiry(new Date(base + (23 * 60 + 41) * 60000).toISOString(), base),
    'Deleted in 23 h 41 min',
  );
  assert.equal(formatRelativeExpiry(new Date(base - 1000).toISOString(), base), 'Expired');
});

const cases = [
  ['failed with partial results', 'failed', ['nothing'], 'failed'],
  ['nothing plus timeout', 'done', ['nothing', 'timeout'], 'incomplete'],
  ['nothing plus error', 'done', ['nothing', 'error'], 'incomplete'],
  ['nothing plus skipped', 'done', ['nothing', 'skipped'], 'incomplete'],
  ['all skipped', 'done', ['skipped', 'skipped'], 'skipped'],
  ['all timeouts', 'done', ['timeout'], 'timeout'],
  ['all errors', 'done', ['error'], 'failed'],
  ['complete with no findings', 'done', ['nothing', 'nothing'], 'clean'],
  ['complete with findings', 'done', ['found', 'nothing'], 'findings'],
  ['still scanning', 'running', ['nothing'], 'running'],
  ['missing planned result', 'done', ['nothing'], 'incomplete', 2],
  ['only one of two reported skipped', 'done', ['skipped'], 'incomplete', 2],
  ['only one of two reported timeout', 'done', ['timeout'], 'incomplete', 2],
  ['only one of two reported error', 'done', ['error'], 'incomplete', 2],
  ['two timeouts with a third result missing', 'done', ['timeout', 'timeout'], 'incomplete', 3],
  ['no planned results returned', 'done', [], 'incomplete', 2],
  ['partial findings remain visible', 'done', ['found'], 'findings', 2],
  ['partial timeout while scanning', 'running', ['timeout'], 'running', 2],
  ['explicit failure with missing results', 'failed', ['skipped'], 'failed', 2],
];

for (const [name, status, states, expected, totalTools = states.length] of cases) {
  test(name, () => {
    const prepared = prepareToolResults(
      states.map((state, index) => ({
        tool: `tool-${index}`,
        output: { analyzer_status: state },
      })),
    );
    const verdict = summarizeVerdict({ status, total_tools: totalTools }, prepared);
    assert.equal(verdict.overallState, expected);
    if (expected === 'incomplete') assert.equal(verdict.headline, 'Analysis incomplete');
    if (states.length < totalTools) assert.equal(verdict.hasIncompleteChecks, true);
    assert.equal(verdict.headline === 'No flags detected', expected === 'clean');
  });
}
