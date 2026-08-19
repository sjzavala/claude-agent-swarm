# harness-bench

Run the same task with one Claude agent, then with four, then with a panel of three plus a
judge — and measure whether the extra agents actually earned their keep.

```bash
npm install
node src/cli.mjs --repo ../borrower-search --dry-run   # plan and worst-case spend
node src/cli.mjs --repo ../borrower-search             # run it
```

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

## Built on

The [Claude Agent SDK](https://code.claude.com/docs/en/agent-sdk) (`query()` with programmatic
`agents`). Note the SDK also ships a [`Workflow` tool](https://code.claude.com/docs/en/workflows)
for script-driven orchestration at the scale of dozens to hundreds of agents — if you want to
*run* a large fan-out rather than *measure* one, reach for that first. This repo deliberately
doesn't rebuild it.

## License

MIT
