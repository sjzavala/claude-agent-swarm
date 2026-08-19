import test from 'node:test';
import assert from 'node:assert/strict';

import { score, claims, pathsMatch, checkOverlap, perfectFindings } from './score.mjs';

const TASK = {
  groundTruth: [
    { id: 'BUG-1', summary: 'search is case sensitive', matches: [/case[- ]?sensitiv/i], file: 'server/routes.js' },
    { id: 'BUG-2', summary: 'pagination drops a record per page', matches: [/pagination.*(drop|miss)|off.by.one/i] },
    { id: 'BUG-3', summary: 'full SSN in the API response', matches: [/ssn|social security/i] },
  ],
};

const finding = (text, file = null) => ({ id: null, text, file });

test('a finding claims the item its matcher describes', () => {
  assert.equal(claims(finding('Search is case-sensitive'), TASK.groundTruth[0]), true);
  assert.equal(claims(finding('Search is case-sensitive'), TASK.groundTruth[1]), false);
});

test('a cited file that contradicts the ground truth breaks the claim', () => {
  assert.equal(claims(finding('case sensitive', 'client/src/App.jsx'), TASK.groundTruth[0]), false);
  assert.equal(claims(finding('case sensitive', 'server/routes.js'), TASK.groundTruth[0]), true);
});

test('a correct finding that omitted the file still counts', () => {
  // Otherwise the benchmark measures how well a strategy fills in optional metadata,
  // rather than whether it found the bug.
  assert.equal(claims(finding('search is case sensitive'), TASK.groundTruth[0]), true);
});

test('a perfect run scores 1', () => {
  const result = score(TASK, perfectFindings(TASK));
  assert.equal(result.score, 1);
  assert.equal(result.precision, 1);
  assert.equal(result.recall, 1);
  assert.deepEqual(result.missed, []);
});

test('an empty run scores 0 rather than dividing by zero', () => {
  const result = score(TASK, []);
  assert.equal(result.score, 0);
  assert.equal(result.recall, 0);
  assert.equal(result.precision, 0);
});

test('recall counts distinct items, not findings', () => {
  const result = score(TASK, [finding('search is case sensitive'), finding('pagination drops a row')]);
  assert.equal(result.found, 2);
  assert.equal(result.recall, 2 / 3);
  assert.deepEqual(result.missed, ['BUG-3']);
});

test('invented findings cost precision', () => {
  // The behaviour the whole precision axis exists for: fanning out more agents finds more
  // real defects *and* invents more imaginary ones.
  const result = score(TASK, [
    finding('search is case sensitive'),
    finding('the header colour is slightly off'),
    finding('the favicon is missing'),
  ]);
  assert.equal(result.found, 1);
  assert.equal(result.precision, 1 / 3);
  assert.equal(result.falsePositives.length, 2);
});

test('reporting the same real bug twice is untidy, not wrong', () => {
  // It must not raise recall, and it must not be scored as a false positive — the claim
  // is true both times.
  const result = score(TASK, [finding('search is case sensitive'), finding('queries are case-sensitive')]);
  assert.equal(result.found, 1);
  assert.equal(result.duplicates, 1);
  assert.equal(result.precision, 1, 'both findings were true claims');
  assert.deepEqual(result.falsePositives, []);
});

test('F1 balances a strategy that reports everything against one that reports nothing', () => {
  const spammy = score(TASK, [
    ...perfectFindings(TASK),
    ...Array.from({ length: 20 }, (_, i) => finding(`speculative issue ${i}`)),
  ]);
  const cautious = score(TASK, [finding('search is case sensitive')]);

  assert.equal(spammy.recall, 1, 'it did find everything');
  assert.ok(spammy.precision < 0.2, 'by reporting a great deal of noise');
  assert.equal(cautious.precision, 1, 'the cautious run was right about what it reported');
  assert.ok(cautious.score > spammy.score, 'and F1 prefers it to the shotgun');
});

test('pathsMatch tolerates the different roots agents report paths from', () => {
  assert.equal(pathsMatch('server/routes.js', 'routes.js'), true);
  assert.equal(pathsMatch('./server/routes.js', 'server/routes.js'), true);
  assert.equal(pathsMatch('server\\routes.js', 'server/routes.js'), true);
  assert.equal(pathsMatch('server/routes.js', 'server/data.js'), false);
  // Same basename under a different directory is a different file. Matching those would
  // let a finding about the wrong `routes.js` claim the bug.
  assert.equal(pathsMatch('server/routes.js', 'other/routes.js'), false);
  assert.equal(pathsMatch('', 'server/routes.js'), false);
});

test('checkOverlap passes a task whose items are distinct', () => {
  assert.deepEqual(checkOverlap(TASK), []);
});

test('checkOverlap catches matchers that could claim each other', () => {
  // An overlap makes the scorer deterministic but arbitrary — which item a finding lands
  // on depends on array order. Better to fail at authoring time.
  const sloppy = {
    groundTruth: [
      { id: 'A', summary: 'search is broken', matches: [/search/i] },
      { id: 'B', summary: 'search is slow', matches: [/search/i] },
    ],
  };
  const collisions = checkOverlap(sloppy);
  assert.equal(collisions.length, 2);
  assert.deepEqual(collisions[0], { id: 'A', alsoMatches: ['B'] });
});
