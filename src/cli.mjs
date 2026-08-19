#!/usr/bin/env node
/**
 * claude-agent-swarm — does the extra orchestration actually help?
 *
 *   claude-agent-swarm --repo ../borrower-search
 *   claude-agent-swarm --repo ../borrower-search --strategies fanout-verify --trials 1
 *   claude-agent-swarm --repo ../borrower-search --dry-run
 *
 * Real agents cost real money, so `--dry-run` prints the plan and an estimate and exits.
 * Run it first.
 */

import { writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

import { borrowerSearchBugs } from '../tasks/borrower-search-bugs.mjs';
import { STRATEGIES, strategyByName } from './strategies.mjs';
import { runBenchmark, neverFound } from './bench.mjs';
import { renderReport } from './report.mjs';

const DEFAULTS = {
  trials: 3,
  model: 'claude-opus-5',
  // Per trial. A runaway fan-out is the failure mode that costs money rather than time,
  // and the SDK enforces this server-side via maxBudgetUsd.
  budget: 2,
};

function parseArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i++) {
    if (!argv[i].startsWith('--')) continue;
    const key = argv[i].slice(2);
    const next = argv[i + 1];
    if (next !== undefined && !next.startsWith('--')) {
      args[key] = next;
      i++;
    } else {
      args[key] = true;
    }
  }
  return args;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));

  if (args.help) {
    process.stdout.write(HELP);
    return;
  }

  const repoPath = resolve(args.repo ?? '../borrower-search');
  if (!existsSync(repoPath)) {
    throw new Error(`no checkout at ${repoPath} — pass --repo <path to borrower-search>`);
  }

  const task = borrowerSearchBugs({ repoPath });
  const strategies = args.strategies
    ? String(args.strategies).split(',').map((s) => strategyByName(s.trim()))
    : STRATEGIES;
  const trials = Number(args.trials ?? DEFAULTS.trials);
  const model = args.model ?? DEFAULTS.model;
  const budgetUsd = Number(args.budget ?? DEFAULTS.budget);

  const plan =
    `task       ${task.id} (${task.groundTruth.length} known items)\n` +
    `repo       ${repoPath}\n` +
    `model      ${model}\n` +
    `strategies ${strategies.map((s) => s.name).join(', ')}\n` +
    `trials     ${trials} per strategy → ${strategies.length * trials} runs\n` +
    `budget     $${budgetUsd.toFixed(2)} per trial, so at most $${(strategies.length * trials * budgetUsd).toFixed(2)} total\n`;

  process.stderr.write(`\n${plan}\n`);

  if (args['dry-run']) {
    process.stderr.write('dry run — nothing was executed.\n');
    if (trials < 3) {
      process.stderr.write('\nnote: fewer than 3 trials never produces a verdict, by design.\n');
    }
    return;
  }

  const started = Date.now();
  const benchmark = await runBenchmark({
    task,
    strategies,
    trials,
    model,
    budgetUsd,
    onEvent(event) {
      if (event.type === 'trial:start') {
        process.stderr.write(`▸ ${event.strategy} trial ${event.trial}/${event.of} … `);
      }
      if (event.type === 'trial:done') {
        const t = event.trial;
        process.stderr.write(
          `${t.ok ? '' : 'FAILED '}F1 ${(t.score * 100).toFixed(0)}% ` +
            `(${t.found}/${t.total} found, ${t.falsePositives.length} false) ` +
            `$${t.costUsd.toFixed(3)} ${(t.durationMs / 1000).toFixed(0)}s\n`,
        );
      }
    },
  });

  const report = renderReport(benchmark, { neverFound: neverFound(benchmark, task) });
  const out = args.out ?? `results/${task.id}.md`;
  mkdirSync(dirname(resolve(out)), { recursive: true });
  writeFileSync(resolve(out), `${report}\n`);
  writeFileSync(resolve(out).replace(/\.md$/, '.json'), `${JSON.stringify(benchmark, null, 2)}\n`);

  process.stdout.write(`\n${report}\n`);
  process.stderr.write(
    `\nwrote ${out} in ${((Date.now() - started) / 1000 / 60).toFixed(1)} min ` +
      `for $${benchmark.ranked.reduce((sum, r) => sum + r.cost.median * trials, 0).toFixed(2)} (median × trials)\n`,
  );
}

const HELP = `claude-agent-swarm — does the extra orchestration actually help?

  --repo <path>         borrower-search checkout (default ../borrower-search)
  --strategies a,b      subset to run (default: all — ${STRATEGIES.map((s) => s.name).join(', ')})
  --trials <n>          trials per strategy (default ${DEFAULTS.trials}; fewer than 3 never yields a verdict)
  --model <id>          default ${DEFAULTS.model}
  --budget <usd>        per-trial ceiling (default ${DEFAULTS.budget})
  --out <path>          report path (default results/<task>.md)
  --dry-run             print the plan and the worst-case spend, run nothing
  --help
`;

main().catch((error) => {
  process.stderr.write(`\nclaude-agent-swarm: ${error.message}\n`);
  process.exitCode = 1;
});
