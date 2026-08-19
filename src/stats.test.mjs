import test from 'node:test';
import assert from 'node:assert/strict';

import { summarise, overlaps, compare, recommend, MIN_TRIALS_FOR_A_VERDICT } from './stats.mjs';

const entry = (strategy, scores, costs, durations = scores.map(() => 1000)) => ({
  strategy,
  scores,
  costs,
  durations,
});

test('summarise handles odd and even sample sizes', () => {
  assert.equal(summarise([1, 2, 3]).median, 2);
  assert.equal(summarise([1, 2, 3, 4]).median, 2.5);
  assert.deepEqual(
    { min: summarise([3, 1, 2]).min, max: summarise([3, 1, 2]).max },
    { min: 1, max: 3 },
    'it sorts before indexing',
  );
});

test('summarise ignores values that are not finite', () => {
  const s = summarise([1, NaN, 3, undefined, Infinity]);
  assert.equal(s.n, 2);
  assert.equal(s.median, 2);
});

test('summarise of nothing is zero rather than NaN', () => {
  assert.deepEqual(summarise([]), { n: 0, median: 0, min: 0, max: 0, mean: 0, spread: 0 });
});

test('a single trial per strategy never produces a verdict', () => {
  // The exact temptation this module exists to block: run each once, one number is
  // bigger, publish.
  const { verdict } = compare([entry('fanout', [0.9], [0.60]), entry('single', [0.2], [0.05])]);
  assert.equal(verdict.separated, false);
  assert.match(verdict.reason, /too few to separate/);
});

test('overlapping ranges are reported as inconclusive, not as a win', () => {
  const { verdict, ranked } = compare([
    entry('fanout', [0.70, 0.55, 0.80], [0.60, 0.62, 0.58]),
    entry('single', [0.50, 0.75, 0.60], [0.05, 0.06, 0.05]),
  ]);
  assert.equal(ranked[0].strategy, 'fanout', 'it still leads on median');
  assert.equal(verdict.separated, false);
  assert.equal(verdict.leader, 'fanout');
  assert.match(verdict.reason, /overlaps/);
});

test('a genuinely separated result is called', () => {
  const { verdict } = compare([
    entry('fanout', [0.80, 0.85, 0.90], [0.60, 0.62, 0.58]),
    entry('single', [0.20, 0.30, 0.35], [0.05, 0.06, 0.05]),
  ]);
  assert.equal(verdict.separated, true);
  assert.equal(verdict.winner, 'fanout');
  assert.match(verdict.reason, /sits entirely above/);
});

test('one strategy alone is never a winner', () => {
  const { verdict } = compare([entry('single', [0.5, 0.6, 0.7], [0.05, 0.05, 0.05])]);
  assert.equal(verdict.separated, false);
  assert.match(verdict.reason, /nothing to compare/);
});

test('comparing nothing does not throw', () => {
  const { ranked, verdict, recommendation } = compare([]);
  assert.deepEqual(ranked, []);
  assert.equal(verdict.separated, false);
  assert.equal(recommendation, null);
});

test('the recommendation is the cheapest option indistinguishable from the leader', () => {
  // The question a team actually has. Fanout tops the table, but its range overlaps
  // single's, so the extra spend has not been shown to buy anything.
  const { recommendation } = compare([
    entry('fanout', [0.70, 0.55, 0.80], [0.60, 0.62, 0.58]),
    entry('single', [0.50, 0.75, 0.60], [0.05, 0.06, 0.05]),
  ]);
  assert.equal(recommendation.strategy, 'single');
  assert.equal(recommendation.alsoConsider, 'fanout');
  assert.match(recommendation.reason, /92% lower median cost/);
  assert.match(recommendation.reason, /has not been shown to buy anything/);
});

test('when the leader is genuinely separated it is also the recommendation', () => {
  const { recommendation } = compare([
    entry('fanout', [0.80, 0.85, 0.90], [0.60, 0.62, 0.58]),
    entry('single', [0.20, 0.30, 0.35], [0.05, 0.06, 0.05]),
  ]);
  assert.equal(recommendation.strategy, 'fanout');
  assert.match(recommendation.reason, /nothing cheaper matches it/);
});

test('ties on quality are broken by cost, not by declaration order', () => {
  const { ranked } = compare([
    entry('expensive', [0.6, 0.6, 0.6], [0.90, 0.90, 0.90]),
    entry('cheap', [0.6, 0.6, 0.6], [0.10, 0.10, 0.10]),
  ]);
  assert.equal(ranked[0].strategy, 'cheap');
});

test('efficiency is quality per dollar, and free runs do not divide by zero', () => {
  const { ranked } = compare([entry('a', [0.5, 0.5, 0.5], [0.25, 0.25, 0.25]), entry('b', [0.4, 0.4, 0.4], [0, 0, 0])]);
  assert.equal(ranked.find((r) => r.strategy === 'a').efficiency, 2);
  assert.equal(ranked.find((r) => r.strategy === 'b').efficiency, 0);
});

test('overlaps is symmetric and treats touching ranges as overlapping', () => {
  assert.equal(overlaps({ min: 0, max: 1 }, { min: 1, max: 2 }), true);
  assert.equal(overlaps({ min: 1, max: 2 }, { min: 0, max: 1 }), true);
  assert.equal(overlaps({ min: 0, max: 0.9 }, { min: 1, max: 2 }), false);
});

test('the verdict threshold is stated, not buried', () => {
  assert.equal(MIN_TRIALS_FOR_A_VERDICT, 3);
});

test('recommend on an empty ranking returns null', () => {
  assert.equal(recommend([]), null);
});
