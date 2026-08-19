/**
 * Rendering. The verdict comes before the leaderboard on purpose.
 *
 * A table invites you to read the top row as the answer. Putting the verdict — usually
 * "these are not separated" — above it makes the honest reading the first one.
 */

export function renderReport(benchmark, { neverFound = [] } = {}) {
  const { task, model, trials, ranked, verdict, recommendation, results } = benchmark;
  const lines = [
    `# ${task.id}`,
    '',
    `${task.description} — ${task.items} known items, ${trials} trial${trials === 1 ? '' : 's'} per strategy` +
      `${model ? `, ${model}` : ''}.`,
    '',
    '## Verdict',
    '',
  ];

  if (verdict.separated) {
    lines.push(`**${verdict.winner} wins.** ${verdict.reason}.`);
  } else {
    lines.push(`**No separation.** ${verdict.reason}.`);
  }

  // A run where the cap did the killing is measuring the cap. Say so above the table,
  // because a leaderboard with a zero in it looks like a finding and reads as one.
  const capped = results.filter((e) => e.budgetExhausted > 0);
  if (capped.length > 0) {
    lines.push(
      '',
      '> ⚠️ **This comparison is not fair.** ' +
        capped
          .map((e) => `\`${e.strategy}\` hit the per-agent budget ceiling on ${e.budgetExhausted} of ${e.trials.length} trials`)
          .join('; ') +
        '. A trial the benchmark stopped is not a strategy that failed, and it scores zero either way — ' +
        'so these numbers partly measure `--budget`. Raise it until nothing is capped, then re-run.',
    );
  }

  if (recommendation) {
    lines.push(
      '',
      `**Recommended: \`${recommendation.strategy}\`** — ${recommendation.reason}.` +
        (recommendation.alsoConsider ? ` Highest median was \`${recommendation.alsoConsider}\`.` : ''),
    );
  }

  lines.push(
    '',
    '## Leaderboard',
    '',
    '| Strategy | F1 (median) | Range | Precision | Recall | Cost | Latency | F1/$ | Failed |',
    '|---|---|---|---|---|---|---|---|---|',
    ...ranked.map((r) => {
      const entry = results.find((e) => e.strategy === r.strategy);
      const precision = median(entry.trials.map((t) => t.precision));
      const recall = median(entry.trials.map((t) => t.recall));
      return [
        `| \`${r.strategy}\``,
        pct(r.quality.median),
        `${pct(r.quality.min)}–${pct(r.quality.max)}`,
        pct(precision),
        pct(recall),
        usd(r.cost.median),
        `${(r.duration.median / 1000).toFixed(0)}s`,
        r.efficiency.toFixed(1),
        `${r.failures || '—'} |`,
      ].join(' | ');
    }),
  );

  if (neverFound.length > 0) {
    lines.push(
      '',
      '## Never found by anything',
      '',
      `${neverFound.join(', ')} — no strategy found ${neverFound.length === 1 ? 'this' : 'these'} in any trial.`,
      '',
      'Before reading that as difficulty, check the matcher. An item nothing ever claims is more',
      'often a matcher too narrow to accept how the defect is actually worded, and it caps every',
      "strategy's recall equally — which quietly compresses the differences this benchmark exists",
      'to measure.',
    );
  }

  lines.push('', '## Per-trial', '');
  for (const entry of results) {
    lines.push(`### \`${entry.strategy}\``, '', `${entry.description}`, '');
    lines.push('| Trial | F1 | Found | Reported | False positives | Cost | Agent calls |', '|---|---|---|---|---|---|---|');
    for (const t of entry.trials) {
      lines.push(
        `| ${t.n}${t.ok ? '' : ' ⚠️'} | ${pct(t.score)} | ${t.found}/${t.total} | ${t.reported} | ` +
          `${t.falsePositives.length} | ${usd(t.costUsd)} | ${t.calls} |`,
      );
    }
    const missed = countMisses(entry.trials);
    if (missed.length > 0) {
      lines.push('', `Missed most often: ${missed.slice(0, 5).map(([id, n]) => `${id} (${n}/${entry.trials.length})`).join(', ')}`);
    }
    if (entry.failures > 0) {
      const errors = [...new Set(entry.trials.flatMap((t) => t.errors))];
      lines.push('', `⚠️ ${entry.failures} trial(s) failed: ${errors.join('; ')}`);
    }
    lines.push('');
  }

  lines.push(
    '## How to read this',
    '',
    '- **F1** balances finding everything against reporting only real things. A strategy that',
    '  reports every hypothesis it forms scores high recall and poor precision, and lands below a',
    '  cautious one that reported less and was right.',
    '- **Range** is the full observed spread, not a confidence interval. Overlapping ranges mean',
    '  the ordering is not established at this sample size.',
    '- **Cost** is `total_cost_usd` from the SDK, which covers subagents and sidechains — not just',
    '  the main loop.',
    '- A **failed trial scores zero** rather than being dropped. Falling over is a property of the',
    '  strategy.',
  );

  return lines.join('\n');
}

function countMisses(trials) {
  const counts = new Map();
  for (const t of trials) for (const id of t.missed) counts.set(id, (counts.get(id) ?? 0) + 1);
  return [...counts.entries()].sort((a, b) => b[1] - a[1]);
}

function median(values) {
  const clean = [...values].sort((a, b) => a - b);
  if (clean.length === 0) return 0;
  const mid = Math.floor(clean.length / 2);
  return clean.length % 2 === 0 ? (clean[mid - 1] + clean[mid]) / 2 : clean[mid];
}

function pct(n) {
  return `${(n * 100).toFixed(0)}%`;
}

function usd(n) {
  return n >= 1 ? `$${n.toFixed(2)}` : `$${n.toFixed(3)}`;
}
