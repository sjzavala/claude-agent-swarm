# claude-agent-swarm

[![CI](https://github.com/sjzavala/claude-agent-swarm/actions/workflows/ci.yml/badge.svg)](https://github.com/sjzavala/claude-agent-swarm/actions/workflows/ci.yml)

Run the same task with **one** Claude agent, then with **nine**, and measure whether the extra
agents actually earned their keep.

```bash
npm install
node src/cli.mjs --repo ../borrower-search --dry-run   # plan and worst-case spend
node src/cli.mjs --repo ../borrower-search             # run it
```

Built on the [Claude Agent SDK](https://code.claude.com/docs/en/agent-sdk). Every strategy
below spawns real subagents through `query()`'s programmatic `agents` option — four parallel
finders with different lenses, a skeptic per finding, a panel of three plus a judge.

> **This measures swarms, it doesn't orchestrate them.** If you want to *run* a large fan-out
> in production, the SDK's [`Workflow` tool](https://code.claude.com/docs/en/workflows) already
> does script-driven orchestration at the scale of dozens to hundreds of agents, and this repo
> deliberately doesn't rebuild it. What's missing from that picture is any way to tell whether
> the fan-out beat a single agent or just cost six times more. That's what this answers.

---

## The strategies

Three ways to spend tokens on the same problem. Each gets the **identical task prompt** and
returns the **identical output shape**; only the orchestration differs, because that's the
independent variable.

| Strategy | Agents per trial | The claim being tested |
|---|---|---|
| `single` | 1 | The control. Every claim about multi-agent work is implicitly a claim against this. |
| `fanout-verify` | 4 finders + 1 skeptic per finding | Distinct lenses raise recall; adversarial verification raises precision. |
| `judge-panel` | 3 independent + 1 judge | Independent agreement is evidence, not an echo. |

`fanout-verify` is where most of the interesting machinery lives. Four subagents run in
parallel, each prompted to look for exactly one class of defect and ignore everything else —
boundary arithmetic, input handling, data exposure, state and sequencing. Then **every**
surviving finding goes to a skeptic agent whose job is to *refute* it, told to default to
refuted when uncertain. Only findings the skeptic couldn't kill get reported.

Subagent depth is pinned to 1. Without that, a finder spawns its own finders and the
strategy's shape depends on the model's mood rather than on the definition — you'd no longer
be measuring the thing you wrote down.

## The two rules that make the numbers mean anything

**The scorer is a program, never a model.** Ground truth is a list of known items with
hand-written regex matchers. If an LLM graded the runs you'd be measuring two noisy things at
once, and couldn't tell whether a gap was the harness or the grader having a bad day. The
price is real: every task needs hand-authored ground truth, and tasks that can't be scored by
a program aren't admissible here.

**Precision is scored, not just recall.** Fanning out more agents reliably finds more real
defects *and* invents more imaginary ones. A benchmark that counts only recall rewards the
second behaviour as loudly as the first, which is how "more agents is better" becomes
received wisdom. Results are F1.

## It mostly refuses to declare a winner

Agent runs are non-deterministic. Run each strategy once, notice one number is bigger, publish
— that's the trap, and `src/stats.mjs` exists to make it hard:

- Fewer than **3 trials** per strategy → no verdict, whatever the gap looks like.
- Overlapping observed ranges → `No separation`, naming the leader but not crowning it.
- A strategy wins only when its range sits **entirely above** the runner-up's.

At small sample sizes the answer is usually "inconclusive", which is the honest answer at that
sample size and more useful than a leaderboard that reshuffles on the next run.

There's also a second question the leaderboard hides, and it's the one a team actually has —
not *which is best* but **what's the cheapest option I can't distinguish from the best**:

> **Recommended: `single`** — its quality range overlaps `fanout-verify`'s, at 92% lower
> median cost — the extra spend has not been shown to buy anything.

*(Shape of the output, not a measured result — see below for what the first real run actually did.)*

## The first run found three flaws in this benchmark

3 strategies × 3 trials against `borrower-search`, Opus 5, $13.24, 28 minutes. It produced a
tidy leaderboard that should not be believed, and finding out why was worth more than the
result would have been.

| Strategy | F1 (median) | Range | Precision | Recall | Cost | Failed |
|---|---|---|---|---|---|---|
| `single` | 90% | 82–95% | 91% | 90% | $0.49 | — |
| `judge-panel` | 82% | 78–89% | 100% | 70% | $1.81 | — |
| `fanout-verify` | 0% | 0–90% | 0% | 0% | $2.11 | 2 |

**1. The baseline had a handicap the swarms didn't.** `single` never came near its $2 ceiling
(max $0.985). Both multi-agent strategies were throttled by it — `fanout-verify` was killed
outright twice, and `judge-panel` was handed $2 split four ways, so each panelist got **$0.50**
to do the same job the baseline got $2 for. *Fixed: budget is per agent. More agents cost more
in total, which belongs on the cost axis rather than disguised as a quality result.*

**2. The partial failure was silent.** `combine()` accepted `ok: calls.some(...)`, so a panel
whose members had been killed still reported a healthy trial — it produced an answer, nothing
looked wrong, and its recall was quietly depressed by input that never arrived. *Fixed: every
call must succeed, with `partial` and `budgetExhausted` tracked separately, and the report now
prints a "this comparison is not fair" banner above any leaderboard where the cap did the
killing.*

**3. Precision assumes a closed world — still open.** The one surviving `fanout-verify` trial
found **10/10**, the only run to get everything including the two `single` kept missing. It was
marked down for three false positives:

> malformed pagination params return 200 with nonsense · an unparseable `minScore` is silently
> discarded while the filter box still shows a value · the empty state flashes before any
> request is made

Those look like real defects that simply aren't in `PLANTED-BUGS.md`. Scoring "not in ground
truth" as "wrong" punishes the most thorough strategy — and precision was the axis meant to
keep this honest. Every available fix (an `unplanted` allowlist, scoring only claims that
contradict the code, demoting precision to a diagnostic) changes what the benchmark *means*, so
it is deliberately unfixed until that choice is made.

**So the honest state: the harness works, and has not yet produced a comparison worth quoting.**
The one real signal is that the lens-based fan-out did find all ten bugs, including the two the
single agent kept missing — whether that survives a fair comparison is exactly what has not
been measured.

## The task

[`borrower-search`](https://github.com/sjzavala/borrower-search) is a QA sandbox with exactly
ten deliberately planted bugs, documented in its `PLANTED-BUGS.md`. The ground truth here is a
transcription of that file — a benchmark that already existed and wasn't written to flatter
anybody's agent.

The repo is read-only for every strategy, so trials can't contaminate each other.

Adding a task means writing `groundTruth` with matchers and an `extract` function. Before any
run, `checkAdmissible` and `checkOverlap` reject a task whose items have duplicate ids, no
matchers, or matchers that could claim each other — an overlap makes scoring deterministic but
*arbitrary*, since which item a finding lands on would depend on array order.

## Cost

Real agents, real money. `--dry-run` prints the worst case and exits; run it first.

`--budget` is a per-trial ceiling enforced by the SDK (`maxBudgetUsd`), which is what stops a
runaway fan-out. Cost is read from `total_cost_usd`, which covers subagents and sidechains —
the SDK's `usage` field is main-loop only, so scoring a fan-out on `usage` would make it look
about as cheap as a single agent and the whole benchmark would tilt toward the expensive
strategies.

```
--repo <path>       borrower-search checkout
--strategies a,b    subset to run
--trials <n>        default 3
--model <id>        default claude-opus-5
--budget <usd>      per-trial ceiling, default 2
--out <path>        default results/<task>.md
--dry-run
```

## How it's tested

The deterministic half — scoring, ranking, admissibility, ground truth — is covered by
`node --test` with no network, no key, and no spend. That's the same engine/IO split
[flake-radar](https://github.com/sjzavala/flake-radar) uses.

The tests worth reading are the negative ones: that reporting the same real bug twice is
untidy rather than wrong, that a shotgun run scores *below* a cautious one despite perfect
recall, that a single trial never produces a verdict, and that the recommendation prefers the
cheaper indistinguishable option over the table-topping one.

Ground truth has its own tests: every bug is matched from the phrasing a competent reviewer
would actually use, not from its own summary — matchers tuned to their own summary pass the
suite and fail every real run.

## Also worth knowing

Subagents are defined programmatically via `query()`'s `agents` option, not as
`.claude/agents/*.md` files, so a strategy is entirely described by its entry in
`src/strategies.mjs` and doesn't depend on anything in your filesystem. `settingSources: []`
for the same reason: no CLAUDE.md, no personal settings, no project skills. A benchmark whose
result depends on whose laptop ran it isn't measuring the harness.

## License

MIT
