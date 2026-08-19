/**
 * Statistics — mostly about refusing to answer.
 *
 * Agent runs are non-deterministic, so a single trial per strategy tells you almost
 * nothing, and the temptation is enormous: you run each strategy once, one number is
 * bigger, and you write a blog post. This module exists to make that hard.
 *
 * The rule is deliberately conservative: a strategy wins only when its observed range does
 * not overlap the runner-up's. With a handful of trials that verdict is usually
 * "inconclusive", which is the honest answer at that sample size — and saying so is more
 * useful than a leaderboard whose order reshuffles on the next run.
 *
 * There is a second question the leaderboard hides, and it is the one a team actually
 * needs: not "which is best" but **"what is the cheapest option I can't distinguish from
 * the best"**. A strategy that wins by two points at six times the cost is a loss.
 */

/** Never call a winner from fewer than this many trials, however wide the gap looks. */
export const MIN_TRIALS_FOR_A_VERDICT = 3;

export function summarise(values) {
  const clean = values.filter((v) => Number.isFinite(v)).sort((a, b) => a - b);
  if (clean.length === 0) return { n: 0, median: 0, min: 0, max: 0, mean: 0, spread: 0 };

  const mid = Math.floor(clean.length / 2);
  const median = clean.length % 2 === 0 ? (clean[mid - 1] + clean[mid]) / 2 : clean[mid];

  return {
    n: clean.length,
    median,
    min: clean[0],
    max: clean[clean.length - 1],
    mean: clean.reduce((a, b) => a + b, 0) / clean.length,
    spread: clean[clean.length - 1] - clean[0],
  };
}

/** Two ranges overlap if neither sits entirely above the other. */
export function overlaps(a, b) {
  return a.min <= b.max && b.min <= a.max;
}

/**
 * Rank strategies and say — carefully — whether the ranking means anything.
 *
 * `entries` is `[{strategy, scores: number[], costs: number[], durations: number[]}]`.
 */
export function compare(entries) {
  const ranked = entries
    .map((entry) => {
      const quality = summarise(entry.scores);
      const cost = summarise(entry.costs);
      const duration = summarise(entry.durations ?? []);
      return {
        strategy: entry.strategy,
        quality,
        cost,
        duration,
        // Quality bought per dollar. Meaningless in isolation; useful for ordering
        // strategies that the verdict could not separate on quality alone.
        efficiency: cost.median > 0 ? quality.median / cost.median : 0,
        failures: entry.failures ?? 0,
      };
    })
    .sort((a, b) => b.quality.median - a.quality.median || a.cost.median - b.cost.median);

  return { ranked, verdict: verdictFor(ranked), recommendation: recommend(ranked) };
}

function verdictFor(ranked) {
  if (ranked.length === 0) return { separated: false, reason: 'no strategies were run' };
  if (ranked.length === 1) {
    return { separated: false, reason: 'only one strategy was run, so there is nothing to compare it against' };
  }

  const [best, runnerUp] = ranked;
  const trials = Math.min(best.quality.n, runnerUp.quality.n);

  if (trials < MIN_TRIALS_FOR_A_VERDICT) {
    return {
      separated: false,
      reason: `only ${trials} trial${trials === 1 ? '' : 's'} per strategy — too few to separate anything, whatever the gap looks like`,
    };
  }

  if (overlaps(best.quality, runnerUp.quality)) {
    return {
      separated: false,
      reason:
        `${best.strategy} scored highest on median, but its range ` +
        `[${fmt(best.quality.min)}–${fmt(best.quality.max)}] overlaps ${runnerUp.strategy} ` +
        `[${fmt(runnerUp.quality.min)}–${fmt(runnerUp.quality.max)}], so the ordering is not established`,
      leader: best.strategy,
    };
  }

  return {
    separated: true,
    winner: best.strategy,
    reason:
      `${best.strategy} [${fmt(best.quality.min)}–${fmt(best.quality.max)}] sits entirely above ` +
      `${runnerUp.strategy} [${fmt(runnerUp.quality.min)}–${fmt(runnerUp.quality.max)}] across ${trials} trials`,
  };
}

/**
 * The cheapest strategy whose quality range overlaps the leader's.
 *
 * If a cheaper strategy cannot be distinguished from the best one, the extra spend has not
 * been shown to buy anything — and "not shown to buy anything" is the correct thing to
 * report, rather than quietly recommending the most expensive option because it topped a
 * table by a margin inside the noise.
 */
export function recommend(ranked) {
  if (ranked.length === 0) return null;
  const leader = ranked[0];

  const indistinguishable = ranked.filter((entry) => overlaps(entry.quality, leader.quality));
  const cheapest = [...indistinguishable].sort((a, b) => a.cost.median - b.cost.median)[0];

  if (cheapest.strategy === leader.strategy) {
    return { strategy: leader.strategy, reason: 'it leads on quality and nothing cheaper matches it' };
  }

  const saving = leader.cost.median > 0 ? 1 - cheapest.cost.median / leader.cost.median : 0;
  return {
    strategy: cheapest.strategy,
    reason:
      `its quality range overlaps ${leader.strategy}'s, at ${(saving * 100).toFixed(0)}% lower median cost — ` +
      `the extra spend has not been shown to buy anything`,
    alsoConsider: leader.strategy,
  };
}

function fmt(n) {
  return n.toFixed(2);
}
