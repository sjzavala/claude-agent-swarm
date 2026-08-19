/**
 * Scoring — a program, never a model.
 *
 * Findings arrive as free text, so the join to ground truth is regex matchers written by
 * whoever authored the task. That is the deliberate trade: hand-written matchers are
 * tedious and slightly brittle, and in exchange the same trial scored twice gives the same
 * number, which is the only way to attribute variance to the harness rather than the
 * grader.
 *
 * Precision is scored, not just recall. Fanning out more agents reliably finds more real
 * defects *and* invents more imaginary ones, and a benchmark that counts only recall
 * rewards the second behaviour as loudly as the first.
 */

/** Two paths refer to the same file if one is a suffix of the other on a segment boundary. */
export function pathsMatch(a, b) {
  const x = normalise(a);
  const y = normalise(b);
  if (!x || !y) return false;
  return x === y || x.endsWith(`/${y}`) || y.endsWith(`/${x}`);
}

function normalise(p) {
  return String(p ?? '')
    .trim()
    .replace(/\\/g, '/')
    .replace(/^\.\//, '')
    .replace(/^\/+/, '');
}

/**
 * Does this finding claim this ground-truth item?
 *
 * The file check only applies when the finding actually cites a file. A correct finding
 * that omitted the path is still correct — penalising it would measure how well a strategy
 * fills in optional metadata, not whether it found the bug.
 */
export function claims(finding, item) {
  if (!item.matches.some((re) => re.test(finding.text))) return false;
  if (item.file && finding.file && !pathsMatch(finding.file, item.file)) return false;
  return true;
}

/**
 * Score one strategy's output against a task's ground truth.
 *
 * Duplicates — two findings claiming the same item — are counted but are neither rewarded
 * nor punished: they do not raise recall, and they are not false positives, because the
 * claim is true. Reporting the same real bug twice is untidy, not wrong.
 */
export function score(task, findings) {
  const truth = task.groundTruth;
  const claimed = new Map(); // item id -> findings claiming it
  const falsePositives = [];

  for (const finding of findings) {
    // First match wins. Ground truth is authored so items do not overlap; when a task
    // violates that, `checkOverlap` below is what catches it before a run, rather than the
    // scorer silently picking one.
    const hit = truth.find((item) => claims(finding, item));
    if (!hit) {
      falsePositives.push(finding);
      continue;
    }
    if (!claimed.has(hit.id)) claimed.set(hit.id, []);
    claimed.get(hit.id).push(finding);
  }

  const found = claimed.size;
  const duplicates = [...claimed.values()].reduce((n, list) => n + list.length - 1, 0);
  const truePositiveFindings = findings.length - falsePositives.length;

  const recall = truth.length === 0 ? 0 : found / truth.length;
  const precision = findings.length === 0 ? 0 : truePositiveFindings / findings.length;
  const f1 = precision + recall === 0 ? 0 : (2 * precision * recall) / (precision + recall);

  return {
    score: f1,
    precision,
    recall,
    found,
    total: truth.length,
    reported: findings.length,
    duplicates,
    missed: truth.filter((item) => !claimed.has(item.id)).map((item) => item.id),
    falsePositives: falsePositives.map((f) => f.text.slice(0, 120)),
    matched: [...claimed.keys()].sort(),
  };
}

/**
 * Find ground-truth items whose matchers overlap, using each item's own summary as a probe.
 *
 * An overlap means one finding could legitimately claim either item, so which one it lands
 * on depends on array order — the scorer would be deterministic but arbitrary. Better to
 * fail the task at authoring time than to publish a number nobody can reproduce from the
 * definition.
 */
export function checkOverlap(task) {
  const collisions = [];
  for (const item of task.groundTruth) {
    const probe = { text: `${item.summary}`, file: item.file ?? null };
    const hits = task.groundTruth.filter((other) => claims(probe, other)).map((o) => o.id);
    if (hits.length > 1) collisions.push({ id: item.id, alsoMatches: hits.filter((h) => h !== item.id) });
  }
  return collisions;
}

/** A perfect run finds everything and invents nothing. Used to sanity-check a task. */
export function perfectFindings(task) {
  return task.groundTruth.map((item) => ({ id: item.id, text: item.summary, file: item.file ?? null }));
}
