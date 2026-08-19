/**
 * The strategies under test.
 *
 * Kept in one file on purpose: the whole repo exists to compare these, and the differences
 * between them should be readable side by side rather than spread across four modules.
 *
 * Every strategy gets the *same* task prompt and returns the *same* output shape. The only
 * thing that varies is the orchestration around it — which is the independent variable. A
 * strategy that also rewrote the prompt would be testing two changes at once, so the
 * per-strategy text below is confined to orchestration instructions.
 */

import { runQuery, combine } from './runner.mjs';

const READ_ONLY = ['Read', 'Grep', 'Glob'];

/**
 * The control.
 *
 * Every claim about multi-agent orchestration is implicitly a claim against this, so if a
 * benchmark has no single-agent baseline it has no result — only a ranking of expensive
 * things against each other.
 */
export const single = {
  name: 'single',
  description: 'One agent, no delegation. The control.',
  async run({ task, model, budgetUsd }) {
    const startedAt = Date.now();
    const call = await runQuery({
      prompt: task.prompt,
      outputSchema: task.outputSchema,
      model,
      cwd: task.cwd,
      allowedTools: task.allowedTools ?? READ_ONLY,
      maxBudgetUsd: budgetUsd,
    });
    return { ...combine([call], Date.now() - startedAt), output: call.output };
  },
};

/**
 * Diverse lenses, then adversarial verification.
 *
 * Two claims are being tested at once, and they pull in opposite directions: distinct
 * lenses should raise recall, because a prompt that looks for one class of defect finds
 * more of that class; and skeptical verification should raise precision, because the extra
 * agents also invent more. Whether the pair nets out positive is the question.
 */
export const fanoutVerify = {
  name: 'fanout-verify',
  description: 'One finder per lens, then an independent skeptic per finding.',
  async run({ task, model, budgetUsd }) {
    const startedAt = Date.now();
    const lenses = task.lenses ?? DEFAULT_LENSES;

    const agents = Object.fromEntries([
      ...lenses.map((lens) => [
        `finder-${lens.key}`,
        {
          description: `Finds defects through the ${lens.key} lens. ${lens.description}`,
          prompt:
            `You investigate one class of defect and ignore everything else.\n\n${lens.prompt}\n\n` +
            'Report only what you confirmed by reading the code or observing behaviour. ' +
            'For each finding give the defective behaviour, the evidence, and the file. ' +
            'If you find nothing in your class, say so — a clean result is a real result.',
          tools: READ_ONLY,
        },
      ]),
      [
        'skeptic',
        {
          description: 'Tries to refute a specific claimed defect. Use once per finding.',
          prompt:
            'You are given one claimed defect. Your job is to REFUTE it.\n\n' +
            'Read the relevant code yourself. Look for the reason the claim is wrong: a guard ' +
            'elsewhere, a misread of the logic, intended behaviour, a defect that cannot actually ' +
            'be triggered.\n\n' +
            'Default to refuted when you are uncertain. A false finding costs a reviewer more ' +
            'than a missed one, because it spends their trust as well as their time.\n\n' +
            'Answer with REFUTED or CONFIRMED and one sentence of reasoning.',
          tools: READ_ONLY,
        },
      ],
    ]);

    const prompt =
      `${task.prompt}\n\n` +
      '## How to run this\n\n' +
      `1. Delegate to all ${lenses.length} finder agents in parallel: ` +
      `${lenses.map((l) => `finder-${l.key}`).join(', ')}. Give each the same target and let it work its own class.\n` +
      '2. Collect their findings and drop exact duplicates.\n' +
      '3. For EVERY surviving finding, delegate to the skeptic agent to try to refute it. ' +
      'Give the skeptic the finding and its evidence; it does not see the rest.\n' +
      '4. Report only the findings the skeptic could not refute.\n\n' +
      'Do not investigate anything yourself — your job is to orchestrate and report.';

    const call = await runQuery({
      prompt,
      outputSchema: task.outputSchema,
      model,
      cwd: task.cwd,
      allowedTools: [...(task.allowedTools ?? READ_ONLY), 'Agent'],
      agents,
      maxBudgetUsd: budgetUsd,
      // Depth 1 stops a finder from spawning its own finders, which would make the
      // strategy's shape depend on the model's mood rather than on the definition above.
      env: { CLAUDE_CODE_MAX_SUBAGENT_SPAWN_DEPTH: '1', CLAUDE_CODE_MAX_CONCURRENT_SUBAGENTS: '8' },
    });

    return { ...combine([call], Date.now() - startedAt), output: call.output };
  },
};

/**
 * Independent attempts, then a judge.
 *
 * The panel never sees each other's work, so agreement between them is evidence rather
 * than an echo. This is the strategy people reach for intuitively, and it is also the most
 * expensive per unit of new information — it repeats the whole task N times.
 */
export const judgePanel = {
  name: 'judge-panel',
  description: 'Three independent attempts, merged by a judge that requires corroboration.',
  panelists: 3,
  async run({ task, model, budgetUsd }) {
    const startedAt = Date.now();
    const n = judgePanel.panelists;

    // The budget is PER AGENT, not a total split between them.
    //
    // Dividing a fixed total handicapped this strategy by construction: each panelist does
    // the same job as the `single` baseline, so giving it a quarter of the baseline's
    // allowance measures the division, not the design. The first run of this benchmark did
    // exactly that — panelists were killed at $0.50 while `single` ran to completion on
    // $2 — and the strategy's recall was depressed by input that never arrived.
    //
    // A strategy that runs more agents therefore costs more in total, which is the honest
    // accounting: that cost shows up on the cost axis, where it belongs, instead of being
    // disguised as a quality result.
    const perCall = budgetUsd;

    const panel = await Promise.all(
      Array.from({ length: n }, (_, i) =>
        runQuery({
          // The only per-panelist variation is the ordinal, which keeps the panel
          // independent without turning it into three different tasks.
          prompt: `${task.prompt}\n\n(You are investigator ${i + 1} of ${n}, working independently.)`,
          outputSchema: task.outputSchema,
          model,
          cwd: task.cwd,
          allowedTools: task.allowedTools ?? READ_ONLY,
          maxBudgetUsd: perCall,
        }),
      ),
    );

    const submissions = panel
      .map((call, i) => `### Investigator ${i + 1}\n${JSON.stringify(call.output ?? { findings: [] }, null, 2)}`)
      .join('\n\n');

    const judge = await runQuery({
      prompt:
        `${n} investigators examined the same target independently. Their reports:\n\n${submissions}\n\n` +
        '## Your job\n\n' +
        'Produce the merged list of defects you believe are real.\n\n' +
        '- Merge findings that describe the same underlying defect, even when worded differently.\n' +
        '- A defect found independently by more than one investigator is strong evidence — keep it.\n' +
        '- A defect only one investigator reported needs its evidence to stand on its own. If the ' +
        'evidence is vague, speculative, or describes an opinion rather than a defect, drop it.\n' +
        '- Do not add defects nobody reported.\n\n' +
        'Keep the original evidence text for each finding you keep.',
      outputSchema: task.outputSchema,
      model,
      // The judge reasons over the submissions it was given. No tools, so it cannot go
      // and find a fourth opinion of its own and quietly become a fourth investigator.
      allowedTools: [],
      maxBudgetUsd: perCall,
    });

    return { ...combine([...panel, judge], Date.now() - startedAt), output: judge.output };
  },
};

/** Lenses used when a task does not define its own. */
export const DEFAULT_LENSES = [
  {
    key: 'boundary',
    description: 'Off-by-one, inclusive/exclusive comparisons, pagination arithmetic.',
    prompt:
      'Look only for boundary and arithmetic defects: off-by-one errors, `>` where `>=` was meant, ' +
      'slice and offset arithmetic, page-size maths, values exactly at a limit.',
  },
  {
    key: 'input',
    description: 'Case, whitespace, encoding, and unvalidated input handling.',
    prompt:
      'Look only for input-handling defects: case sensitivity, untrimmed whitespace, unescaped ' +
      'output, missing validation, special characters, and injection.',
  },
  {
    key: 'data',
    description: 'What the API returns that it should not, and what it reports incorrectly.',
    prompt:
      'Look only for data-exposure and data-correctness defects: fields returned that the UI hides, ' +
      'personal data in responses, counts and totals that disagree with the rows they describe.',
  },
  {
    key: 'state',
    description: 'Ordering, races, and state that survives when it should reset.',
    prompt:
      'Look only for state and sequencing defects: unsequenced async responses, state that should ' +
      'reset and does not, filters silently dropped, sort applied to the wrong type.',
  },
];

export const STRATEGIES = [single, fanoutVerify, judgePanel];

export function strategyByName(name) {
  const found = STRATEGIES.find((s) => s.name === name);
  if (!found) throw new Error(`unknown strategy ${JSON.stringify(name)} — try one of ${STRATEGIES.map((s) => s.name).join(', ')}`);
  return found;
}
