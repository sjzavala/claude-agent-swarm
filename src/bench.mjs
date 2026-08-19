/**
 * The benchmark loop: task × strategy × trials.
 *
 * Trials are sequential by default. Running them concurrently would finish sooner and
 * corrupt the latency axis — agents competing for the same CPU and the same rate limit
 * make each other slower, and the strategy that spawns the most agents would be penalised
 * for the benchmark's own scheduling rather than for its design.
 */

import { checkAdmissible } from './task.mjs';
import { checkOverlap, score } from './score.mjs';
import { compare } from './stats.mjs';

/**
 * @param {object} config
 * @param {import('./task.mjs').Task} config.task
 * @param {Array<{name: string, run: Function}>} config.strategies
 * @param {number} [config.trials]
 * @param {string} [config.model]
 * @param {number} [config.budgetUsd]   Per-trial ceiling, passed to the SDK.
 * @param {(event: object) => void} [config.onEvent]
 */
export async function runBenchmark({ task, strategies, trials = 3, model, budgetUsd, onEvent = () => {} }) {
  // Refuse before spending anything. Every check here has cost somebody a wasted run.
  const { admissible, problems } = checkAdmissible(task);
  if (!admissible) throw new Error(`task "${task?.id}" is not admissible:\n  - ${problems.join('\n  - ')}`);

  const collisions = checkOverlap(task);
  if (collisions.length > 0) {
    throw new Error(
      `task "${task.id}" has overlapping ground truth, so scoring would be arbitrary:\n` +
        collisions.map((c) => `  - ${c.id} also matches ${c.alsoMatches.join(', ')}`).join('\n'),
    );
  }

  const results = [];

  for (const strategy of strategies) {
    const entry = { strategy: strategy.name, description: strategy.description, trials: [], failures: 0 };

    for (let i = 0; i < trials; i++) {
      onEvent({ type: 'trial:start', strategy: strategy.name, trial: i + 1, of: trials });

      let run;
      try {
        run = await strategy.run({ task, model, budgetUsd });
      } catch (error) {
        run = { ok: false, costUsd: 0, durationMs: 0, turns: 0, calls: 0, output: null, errors: [String(error)] };
      }

      // A failed trial scores zero rather than being dropped. A strategy that falls over
      // on one run in three is worse than one that never does, and silently discarding
      // the failure would hide exactly that.
      const findings = run.ok ? task.extract(run.output) : [];
      const scored = score(task, findings);
      if (!run.ok) entry.failures += 1;

      const trial = {
        n: i + 1,
        ok: run.ok,
        partial: run.partial ?? false,
        budgetExhausted: run.budgetExhausted ?? false,
        ...scored,
        costUsd: run.costUsd,
        durationMs: run.durationMs,
        turns: run.turns,
        calls: run.calls,
        errors: run.errors ?? [],
      };
      entry.trials.push(trial);
      onEvent({ type: 'trial:done', strategy: strategy.name, trial });
    }

    entry.budgetExhausted = entry.trials.filter((t) => t.budgetExhausted).length;
    results.push(entry);
    onEvent({ type: 'strategy:done', strategy: strategy.name, entry });
  }

  const comparison = compare(
    results.map((entry) => ({
      strategy: entry.strategy,
      scores: entry.trials.map((t) => t.score),
      costs: entry.trials.map((t) => t.costUsd),
      durations: entry.trials.map((t) => t.durationMs),
      failures: entry.failures,
    })),
  );

  return { task: { id: task.id, description: task.description, items: task.groundTruth.length }, model, trials, results, ...comparison };
}

/**
 * Which ground-truth items nobody ever found, across every strategy and trial.
 *
 * Often the most useful output of a run: an item no strategy ever finds is usually a
 * defect in the matcher rather than a hard bug, and it silently caps every score.
 */
export function neverFound(benchmark, task) {
  const everFound = new Set();
  for (const entry of benchmark.results) {
    for (const trial of entry.trials) for (const id of trial.matched) everFound.add(id);
  }
  return task.groundTruth.filter((item) => !everFound.has(item.id)).map((item) => item.id);
}
