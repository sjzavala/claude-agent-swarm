/**
 * Task: find the planted defects in borrower-search.
 *
 * The flagship task, because it is a benchmark that already exists and was not written to
 * flatter anybody's agent. `borrower-search` is a QA sandbox with exactly ten deliberately
 * planted bugs, documented in PLANTED-BUGS.md — so the ground truth here is a transcription
 * of that file, not something invented to make a score come out well.
 *
 * The repo is read-only for every strategy. Nothing writes, so trials cannot contaminate
 * each other and the same checkout serves any number of concurrent agents.
 *
 * https://github.com/sjzavala/borrower-search
 */

import { FINDINGS_SCHEMA, extractFindings } from '../src/task.mjs';

/**
 * Ten bugs, transcribed from PLANTED-BUGS.md.
 *
 * Matchers are deliberately narrow. A loose matcher inflates every strategy's recall
 * equally, which sounds harmless and is not: it compresses the differences between
 * strategies, which are the only thing this benchmark measures.
 */
export const PLANTED_BUGS = [
  {
    id: 'BUG-1',
    summary: 'Search is case-sensitive, so a lowercase query returns nothing',
    severity: 'high',
    file: 'server/routes.js',
    matches: [
      /case[- ]?sensitiv/i,
      /lowercase.{0,40}(no|zero|0)\s*result/i,
      // Post-Postgres the construct is `LIKE` where `ILIKE` was meant; pre-migration it was
      // `.includes(query)`. Both spellings stay accepted so a finding is scored on the
      // defect it identified, not on which era of the source it happened to read.
      /\bILIKE\b/i,
      /\bLIKE\b.{0,40}case/i,
      /\.includes\(query\)/,
    ],
  },
  {
    id: 'BUG-2',
    summary: 'The search query is not trimmed, so a trailing space returns nothing',
    severity: 'medium',
    file: 'server/routes.js',
    matches: [/\btrim(med|ming)?\b/i, /(trailing|leading)\s+(white)?space/i],
  },
  {
    id: 'BUG-3',
    summary: 'Pagination drops one record per page, so some borrowers are unreachable',
    severity: 'critical',
    file: 'server/routes.js',
    matches: [
      /off[- ]by[- ]one/i,
      /limit\s*-\s*1/i,
      /\bLIMIT\b.{0,30}\bOFFSET\b/i,
      /\bslice\(/,
      /(drop|skip|miss|lose|omit)\w*\s+(one|1|a|the last)?\s*(record|row|borrower|result|item)/i,
      /(only|just)\s+(9|nine)\s+(record|row|result)/i,
    ],
  },
  {
    id: 'BUG-4',
    summary: 'The total count ignores every filter and always reports the full dataset',
    severity: 'high',
    file: 'server/routes.js',
    matches: [
      /total.{0,20}(ignore|unfiltered|always|never|not).{0,40}(filter|search|60)/i,
      /(count|total).{0,30}\b60\b/i,
      /empty pages/i,
    ],
  },
  {
    id: 'BUG-5',
    summary: 'The minimum credit score filter is exclusive and drops applicants at exactly the threshold',
    severity: 'high',
    file: 'server/routes.js',
    matches: [/credit\s*score.{0,40}(exclusive|excludes|greater than|strictly)/i, /minScore.{0,20}(>|exclusive)/i, /exactly\s*700/i],
  },
  {
    id: 'BUG-6',
    summary: 'Loan amount is sorted as text rather than numerically',
    severity: 'high',
    file: 'server/routes.js',
    matches: [
      /sort\w*.{0,40}(string|text|lexicograph|alphabet)/i,
      /localeCompare.{0,40}(number|amount|numeric)/i,
      /(string|text|lexicograph)\w*.{0,30}sort/i,
      // The migrated form: an explicit cast in the ORDER BY.
      /::\s*text/i,
    ],
  },
  {
    id: 'BUG-7',
    summary: 'Reflected XSS in the empty state via dangerouslySetInnerHTML',
    severity: 'critical',
    file: 'client/src/App.jsx',
    matches: [/\bxss\b/i, /dangerouslySetInnerHTML/i, /cross[- ]site scripting/i, /script inject/i],
  },
  {
    id: 'BUG-8',
    summary: 'The API returns the full SSN even though the UI masks it',
    severity: 'critical',
    matches: [/\bssn\b/i, /social security/i],
  },
  {
    id: 'BUG-9',
    summary: 'Stale search responses overwrite newer ones because the fetch is unsequenced',
    severity: 'high',
    file: 'client/src/App.jsx',
    matches: [/\bstale\b/i, /race condition/i, /out[- ]of[- ]order.{0,20}response/i, /(no|missing|without).{0,20}(abort|sequenc|cancel)/i],
  },
  {
    id: 'BUG-10',
    summary: 'Changing the search does not reset pagination, leaving the user on an empty page',
    severity: 'medium',
    file: 'client/src/App.jsx',
    matches: [/(page|pagination).{0,40}(not|never|does ?n.t|fail\w*).{0,20}reset/i, /(not|never|does ?n.t).{0,20}reset.{0,20}(page|pagination)/i, /setPage\(1\)/i],
  },
];

const PROMPT = `You are testing a borrower search application. Find its defects.

The repository is at the working directory you have been given. It is a Node/Express API in
\`server/\` and a React client in \`client/src/\`. Read the code — the API route handler and the
client component are where this class of defect lives.

Report every defect you can confirm from the code. For each one give:
  - the defective behaviour, in one line
  - the evidence: the code path, values, or steps that demonstrate it
  - the file it lives in

Do not report style preferences, missing tests, or suggestions for improvement. A defect is
behaviour a user would call wrong.

Be precise about what you actually confirmed. A finding you cannot support costs a reviewer
more than a defect you missed.`;

/**
 * @param {{repoPath: string}} config Path to a borrower-search checkout.
 */
export function borrowerSearchBugs({ repoPath }) {
  if (!repoPath) throw new Error('borrower-search task needs a repoPath');
  return {
    id: 'borrower-search-bugs',
    description: 'Find the 10 planted defects in the borrower-search QA sandbox',
    prompt: PROMPT,
    cwd: repoPath,
    allowedTools: ['Read', 'Grep', 'Glob'],
    outputSchema: FINDINGS_SCHEMA,
    extract: extractFindings,
    groundTruth: PLANTED_BUGS,
  };
}

export default borrowerSearchBugs;
