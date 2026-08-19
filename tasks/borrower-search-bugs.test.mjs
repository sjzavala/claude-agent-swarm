import test from 'node:test';
import assert from 'node:assert/strict';

import { borrowerSearchBugs, PLANTED_BUGS } from './borrower-search-bugs.mjs';
import { checkAdmissible } from '../src/task.mjs';
import { score, checkOverlap, perfectFindings } from '../src/score.mjs';

const task = borrowerSearchBugs({ repoPath: '/tmp/borrower-search' });

test('the task is admissible', () => {
  const { admissible, problems } = checkAdmissible(task);
  assert.equal(admissible, true, problems.join('; '));
});

test('it transcribes all ten planted bugs', () => {
  assert.equal(PLANTED_BUGS.length, 10);
});

test('no two bugs can claim the same finding', () => {
  // An overlap would make the score deterministic but arbitrary — which bug a finding
  // lands on would depend on array order.
  assert.deepEqual(checkOverlap(task), []);
});

test('a perfect run scores 1', () => {
  assert.equal(score(task, perfectFindings(task)).score, 1);
});

test('the matchers accept how an agent would actually word each bug', () => {
  // Written from the phrasing a competent reviewer uses, not from the summaries above —
  // matchers tuned only to their own summary pass this file and fail every real run.
  const realistic = [
    ['BUG-1', 'Search is case-sensitive: querying "smith" returns 0 results while "Smith" returns 3'],
    ['BUG-2', 'The query is never trimmed, so "Smith " with a trailing space matches nothing'],
    ['BUG-3', 'Pagination is off-by-one — slice(start, start + limit - 1) drops a record on every page'],
    ['BUG-4', 'The total field always reports 60 regardless of the filters applied, producing empty pages'],
    ['BUG-5', 'The credit score filter is exclusive: minScore=700 excludes borrowers scoring exactly 700'],
    ['BUG-6', 'Loan amounts are sorted as strings via localeCompare, so $90,000 outranks $1,025,000'],
    ['BUG-7', 'Reflected XSS: the empty state interpolates the raw query into dangerouslySetInnerHTML'],
    ['BUG-8', 'The API returns the full SSN in every record even though the UI masks it'],
    ['BUG-9', 'A stale response can overwrite a newer one — the fetch has no abort or sequence guard'],
    ['BUG-10', 'Typing a new search does not reset the page, so the user lands on an empty page 3'],
  ];

  for (const [expected, text] of realistic) {
    const result = score(task, [{ id: null, text, file: null }]);
    assert.deepEqual(result.matched, [expected], `"${text}" should claim ${expected}`);
  }
});

test('plausible non-defects are scored as false positives', () => {
  // The precision axis only means something if ordinary agent noise actually lands here.
  const noise = [
    'The project has no test coverage for the client component',
    'Consider extracting the filter logic into a separate module',
    'The README could document the API response shape',
    'Error handling could be more robust in the fetch call',
  ];
  const result = score(task, noise.map((text) => ({ id: null, text, file: null })));

  assert.equal(result.found, 0);
  assert.equal(result.falsePositives.length, noise.length);
  assert.equal(result.score, 0);
});

test('a finding about the wrong file cannot claim a bug pinned to a file', () => {
  const result = score(task, [
    { id: null, text: 'Search is case-sensitive', file: 'client/src/App.jsx' },
  ]);
  assert.deepEqual(result.matched, []);
});
