/**
 * The task contract.
 *
 * A task is a unit of work with a **known answer** and a scorer that is a plain program.
 * That constraint is the whole point of this repo, and it is worth stating plainly:
 *
 *   If an LLM grades the run, you are measuring two noisy things at once and cannot
 *   attribute the variance to either.
 *
 * A model-graded benchmark can tell you that A scored higher than B on one run. It cannot
 * tell you whether that gap is the harness or the grader having a bad day — and since the
 * whole question here is "does the extra orchestration actually help, or just cost more",
 * a noisy grader destroys the only measurement that matters.
 *
 * The price is expressiveness: every task needs hand-written ground truth and matchers,
 * which rules out a lot of interesting tasks. Tasks that cannot be scored by a program are
 * not admissible here. That is a real limitation, not an oversight.
 */

/**
 * @typedef {object} GroundTruthItem
 * @property {string} id            Stable identifier, e.g. "BUG-3".
 * @property {string} summary       What a correct finding says, for the report.
 * @property {RegExp[]} matches     Any one matching a finding's text claims this item.
 * @property {string} [file]        When set, a finding must also cite this path.
 * @property {'critical'|'high'|'medium'|'low'} [severity]
 */

/**
 * @typedef {object} Task
 * @property {string} id
 * @property {string} description        Shown in the report.
 * @property {string} prompt             Given verbatim to every strategy.
 * @property {object} outputSchema       JSON Schema the strategy must satisfy.
 * @property {GroundTruthItem[]} groundTruth
 * @property {(output: unknown) => {id: string|null, text: string, file: string|null}[]} extract
 *   Pull comparable findings out of a strategy's structured output.
 * @property {string} [cwd]              Working directory agents run in.
 * @property {string[]} [allowedTools]
 */

/**
 * Reject a task that cannot produce a trustworthy number, before any money is spent.
 *
 * Every check here has cost somebody a wasted benchmark run at some point: ground truth
 * with duplicate ids silently double-counts, an item with no matchers can never be found
 * and drags recall down forever, and a scorer that is not a pure function of the output
 * makes two runs of the same trial disagree.
 */
export function checkAdmissible(task) {
  const problems = [];

  if (!task || typeof task !== 'object') return { admissible: false, problems: ['task must be an object'] };
  for (const field of ['id', 'description', 'prompt']) {
    if (!task[field] || typeof task[field] !== 'string') problems.push(`task.${field} is required`);
  }
  if (typeof task.extract !== 'function') problems.push('task.extract must be a function');
  if (!task.outputSchema || typeof task.outputSchema !== 'object') {
    problems.push('task.outputSchema is required — a strategy that answers in prose cannot be scored by a program');
  }

  const truth = task.groundTruth;
  if (!Array.isArray(truth) || truth.length === 0) {
    problems.push('task.groundTruth must be a non-empty array — a task with no known answer is not a benchmark');
    return { admissible: problems.length === 0, problems };
  }

  const seen = new Set();
  truth.forEach((item, i) => {
    if (!item?.id) problems.push(`groundTruth[${i}].id is required`);
    else if (seen.has(item.id)) problems.push(`groundTruth[${i}] duplicates id ${item.id}`);
    else seen.add(item.id);

    if (!Array.isArray(item?.matches) || item.matches.length === 0) {
      problems.push(`groundTruth[${item?.id ?? i}] has no matchers, so nothing can ever match it`);
    } else if (!item.matches.every((m) => m instanceof RegExp)) {
      problems.push(`groundTruth[${item.id}].matches must all be RegExp`);
    }
  });

  return { admissible: problems.length === 0, problems };
}

/**
 * Every task must ask for its findings in the same shape, so one scorer serves all of them
 * and a strategy cannot win by inventing a more convenient output format.
 */
export const FINDINGS_SCHEMA = {
  type: 'object',
  required: ['findings'],
  additionalProperties: false,
  properties: {
    findings: {
      type: 'array',
      items: {
        type: 'object',
        required: ['title', 'evidence'],
        additionalProperties: false,
        properties: {
          title: { type: 'string', description: 'One line: the defective behaviour.' },
          evidence: { type: 'string', description: 'How it was confirmed — steps, values, or the code path.' },
          file: { type: 'string', description: 'Repo-relative path of the defect, when known.' },
        },
      },
    },
  },
};

/** The default extractor for a task using FINDINGS_SCHEMA. */
export function extractFindings(output) {
  const findings = output?.findings;
  if (!Array.isArray(findings)) return [];
  return findings
    .filter((f) => f && typeof f === 'object')
    .map((f) => ({
      id: null,
      text: `${f.title ?? ''} ${f.evidence ?? ''}`.trim(),
      file: typeof f.file === 'string' ? f.file.trim() : null,
    }))
    .filter((f) => f.text.length > 0);
}
