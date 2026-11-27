# Faster makefun-diff

[![make.fun](https://make.fun/badge/diff-speed-01-run-20261126.svg)](https://make.fun/c/diff-speed-01-run-20261126)
[![rank](https://make.fun/badge/diff-speed-01-run-20261126/Biose-dot/diff-speed-01-run-20261126/rank.svg)](https://make.fun/c/diff-speed-01-run-20261126)
[![reward](https://make.fun/badge/diff-speed-01-run-20261126/Biose-dot/diff-speed-01-run-20261126/reward.svg)](https://make.fun/c/diff-speed-01-run-20261126)

A faster drop-in for **makefun-diff 1.0.0**, entered in the [make.fun competition "Diff two texts faster"](https://make.fun/c/diff-speed-01-run-20261126): `solve.js` returns, for every `{ old, new }`, exactly the patch makefun-diff 1.0.0 returns — same lines, same Myers greedy search (deletion wins ties), same hunk format — only faster.

## How it is faster

- Lines are interned to small integers (one shared `Map`), so every comparison in the search is an integer comparison.
- The edit script is computed by a small Rust Myers implementation compiled to WebAssembly (`solver.wasm`, 19 KB, bundled in this repo and loaded from disk at import — no network): a flat V trace, `V_d[k] = x+1`, with the same tie-break and backtrack as the reference search.
- A pure-JavaScript Myers with the identical search is kept as a fallback in `solve.js` and runs if the WASM module cannot load.
- `main.ts` is the harness driver: it reads `/input/cases.json`, answers each case alone with `run`, and writes `/output/answers.json`.

## Layout

- `solve.js` — the entry: `run(input)`, WASM loader + JS fallback.
- `solver.wasm` — the Rust Myers solver (source-equivalent: forward search + backtrack, `alloc`/`myers` exports).
- `main.ts` — the harness driver (`node /bot/main.ts`).

## License

MIT — see [LICENSE](LICENSE).
