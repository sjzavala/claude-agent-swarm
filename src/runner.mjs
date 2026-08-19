/**
 * The one place that talks to the Agent SDK.
 *
 * Strategies compose `runQuery`; nothing else imports the SDK. That keeps every scoring,
 * ranking and reporting decision testable without a network, a key, or a dollar — which is
 * the same separation flake-radar uses between its engine and the GitHub calls.
 *
 * Cost comes from `total_cost_usd` on the result message, which the SDK documents as
 * covering the whole query pipeline: main loop, subagents, sidechains, and Workflow agents.
 * That matters here more than anywhere — the `usage` field is main-loop only, so a
 * fan-out strategy scored on `usage` would appear to cost roughly what a single agent
 * costs, and the entire benchmark would be a lie in the expensive strategies' favour.
 */

import { query } from '@anthropic-ai/claude-agent-sdk';

/**
 * @typedef {object} QueryResult
 * @property {boolean} ok
 * @property {unknown} output      Parsed structured output, when the call asked for it.
 * @property {string} text         The final assistant text.
 * @property {number} costUsd
 * @property {number} durationMs
 * @property {number} turns
 * @property {string} [error]
 */

/**
 * Run one agent to completion and return a normalised record.
 *
 * Never throws for an agent-side failure: a trial that hit its budget or errored is data
 * about the strategy, not an exception the benchmark should die on. Only a programming
 * error escapes.
 */
export async function runQuery({
  prompt,
  outputSchema,
  model,
  cwd,
  allowedTools = ['Read', 'Grep', 'Glob'],
  agents,
  maxBudgetUsd,
  maxTurns,
  env,
}) {
  const startedAt = Date.now();
  /** @type {any} */
  let last = null;

  try {
    const options = {
      cwd,
      model,
      allowedTools,
      maxTurns,
      maxBudgetUsd,
      // The benchmark measures orchestration, not the user's local configuration. Loading
      // CLAUDE.md, personal settings or project skills would make a result depend on whose
      // machine it ran on, so nothing is inherited from the filesystem.
      settingSources: [],
      // Non-interactive: there is nobody to answer a permission prompt mid-run.
      permissionMode: 'bypassPermissions',
    };
    if (outputSchema) options.outputFormat = { type: 'json_schema', schema: outputSchema };
    if (agents) options.agents = agents;
    if (env) options.env = { ...process.env, ...env };

    for await (const message of query({ prompt, options })) {
      // The SDK emits exactly one result per turn and each carries the running total, so
      // the last one is authoritative — summing them would double-count.
      if (message.type === 'result') last = message;
    }
  } catch (error) {
    return {
      ok: false,
      output: null,
      text: '',
      costUsd: last?.total_cost_usd ?? 0,
      durationMs: Date.now() - startedAt,
      turns: last?.num_turns ?? 0,
      error: error instanceof Error ? error.message : String(error),
    };
  }

  if (!last) {
    return {
      ok: false,
      output: null,
      text: '',
      costUsd: 0,
      durationMs: Date.now() - startedAt,
      turns: 0,
      error: 'the session produced no result message',
    };
  }

  const ok = last.subtype === 'success' && !last.is_error;
  return {
    ok,
    output: parseOutput(last),
    text: typeof last.result === 'string' ? last.result : '',
    costUsd: last.total_cost_usd ?? 0,
    durationMs: last.duration_ms ?? Date.now() - startedAt,
    turns: last.num_turns ?? 0,
    error: ok ? undefined : `${last.subtype}${last.is_error ? ' (is_error)' : ''}`,
  };
}

/**
 * Prefer the structured attachment; fall back to parsing JSON out of the text.
 *
 * The fallback exists because a strategy that made several turns can end on a plain text
 * message, and losing an otherwise good run to a formatting detail would score the SDK's
 * plumbing rather than the orchestration.
 */
export function parseOutput(result) {
  if (result?.structured_output && typeof result.structured_output === 'object') {
    return result.structured_output;
  }
  return parseLooseJson(typeof result?.result === 'string' ? result.result : '');
}

/** Pull the outermost JSON object out of a string that may be wrapped in prose or a fence. */
export function parseLooseJson(text) {
  if (!text) return null;

  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/);
  const candidates = [fenced?.[1], text];

  for (const candidate of candidates) {
    if (!candidate) continue;
    const start = candidate.indexOf('{');
    const end = candidate.lastIndexOf('}');
    if (start === -1 || end <= start) continue;
    try {
      return JSON.parse(candidate.slice(start, end + 1));
    } catch {
      // Try the next candidate rather than failing the trial on a formatting detail.
    }
  }
  return null;
}

/**
 * Combine several agent calls into one strategy-level result.
 *
 * Duration is passed in as measured wall clock rather than derived from the calls: a
 * strategy that runs three agents in parallel and then a judge is neither the sum nor the
 * max of its parts, and latency is one of the three axes being compared.
 */
export function combine(calls, durationMs) {
  const failed = calls.filter((c) => !c.ok);
  const errors = failed.map((c) => c.error).filter(Boolean);
  return {
    // Every call must succeed. An earlier version accepted `some`, which let a panel whose
    // members had been killed mid-run report itself as a healthy trial — the strategy
    // produced an answer, so nothing looked wrong, and its recall was quietly depressed by
    // input it never received. A partial failure is a failure with extra steps.
    ok: failed.length === 0,
    partial: failed.length > 0 && failed.length < calls.length,
    costUsd: calls.reduce((sum, c) => sum + c.costUsd, 0),
    durationMs,
    turns: calls.reduce((sum, c) => sum + c.turns, 0),
    calls: calls.length,
    errors,
    // Budget exhaustion is not the same as the strategy erroring: it means the benchmark's
    // own ceiling stopped the run. Conflating them scores the cap instead of the harness.
    budgetExhausted: errors.some((e) => /maximum budget/i.test(e)),
  };
}
