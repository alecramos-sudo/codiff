# Meat integration — research and plan

Research dropped from the session that created this fork (2026-08-06). Goal:
build boldsoftware/meat's "reading diff" abridgment into this Codiff fork, then
update Alec's local `coding` and `codiff` skills to use it, and fix the
intermittent "Codiff fails to open" issue along the way.

## What meat is

[boldsoftware/meat](https://github.com/boldsoftware/meat) (meat.dev, Bold
Software — the sketch.dev team). Go CLI, Apache-2.0, ~1.9k stars, actively
pushed (last push 2026-08-03). Thesis: agent-written code doesn't need review
for style/nil-checks/imports — you review **concepts, algorithm choices,
architecture**. meat asks a model to drop everything not worth reading and
prints the abridged "reading diff" plus a one-line summary.

Architecture facts (from source, verified 2026-08-06):

- **Edit-plan design, not diff rewriting.** The model emits an edit plan of
  elisions (`meat/editplan.go`) that is applied to the _real_ diff locally and
  validated against it. The model never fabricates diff text. This mirrors
  Codiff's own "validate and repair the walkthrough against the live diff"
  philosophy — the two designs are highly compatible.
- **Honest elision manifest.** `ElisionLine()` (`meat/elision.go`) computes
  locally — never trusting model counts — a line like
  `kept 12/240 changed lines in 3/7 files`, so the reviewer always sees how
  much they are NOT reading.
- **Move detection.** Cross-file moves are detected and prompt branches handle
  move vs no-move cases (`meat/moves.go`, `meat/rubric.go`).
- **Chunking.** Very large diffs split at file/hunk boundaries, abridged chunk
  by chunk (up to a few MB), merged into one reading diff.
- **Caching.** Results cached under `~/.meat` keyed by SHA of
  (rubric/compiler protocol + model + diff contents). The prompt surface is
  hashed (`promptSurface()` in `rubric.go`) so any rubric/prompt change
  invalidates caches. Re-running on an unchanged diff is instant.
- **Models.** Default `gpt-5.6-sol` via OpenAI Responses API, reasoning effort
  `medium` (`meat/openai.go`); `claude-*` ids route to Anthropic Messages
  (`meat/provider.go`). Resolution chain: explicit `-model` → `$MEAT_MODEL` →
  default. Keys: `OPENAI_API_KEY` / `ANTHROPIC_API_KEY` (+ `*_BASE_URL`
  overrides). Note: `gpt-5.6-sol` is already Alec's codex alternate-implementer
  model, so the default aligns with his routing table.
- **CLI.** `meat` (HEAD) · `meat <rev>` · `meat <range>` · `meat -staged` ·
  `meat -w` · stdin pipe. **`-json` emits the result as JSON on stdout** — the
  clean integration hook. `-no-cache` to recompute. Install:
  `go install meat.dev/cmd/meat@latest`.
- **It's slow per commit.** The README explicitly suggests having an agent
  build meat into devtools so results are **pre-processed** before the human
  looks.

License note: Apache-2.0, so both shelling out and porting logic are fine with
attribution.

## Codiff fork orientation

Fork: `alecramos-sudo/codiff` ← upstream `nkzw-tech/codiff` (Electron + Vite +
TypeScript, pnpm monorepo). Top level: `bin/` (CLI entry), `core/`, `web/`
(UI), `electron/`, `service/` (share service), `evals/`, and per-agent-backend
dirs `claude/`, `codex/`, `opencode/`, `pi/` — meat can follow the same
backend-dir pattern. Config lives at `~/.codiff/codiff.jsonc`
(`settings.agentBackend` selects the walkthrough backend). Repo `AGENTS.md`
has the dev loop: `vp check --fix` then `vpr build` after changes; Phosphor
icons preferred.

Local install on this machine: Codiff v1.9.2 via
`brew install --cask nkzw-tech/tap/codiff` (`/opt/homebrew/bin/codiff`).

## Integration design (starting point — validate in session)

Recommended first pass: **shell out to the meat binary with `-json`**, don't
port the Go. Meat owns the rubric, cache, and elision correctness; porting
would fork all three.

- Add a "reading diff" / meat layer to the diff viewer: render only the kept
  hunks, with elided regions collapsed but expandable (the full authoritative
  diff stays one click away — mirror meat's philosophy of honest elision).
- Show the `ElisionLine` manifest (`kept 12/240 changed lines in 3/7 files`)
  prominently in the header so the reviewer knows what they're skipping.
- Pre-process: kick off meat in the background when Codiff opens on a target
  (or when the walkthrough backend runs), so the reading diff is ready by the
  time the human looks — meat's cache makes repeat opens instant.
- Meat view and walkthrough are complementary, not competing: walkthrough =
  narrative ordering with commentary; meat = raw diff minus noise. A toggle
  (command-bar action + keybinding) between full diff / reading diff /
  walkthrough is the likely UX.
- Config: `settings.meat` block in `codiff.jsonc` (binary path, model,
  enabled/auto-preprocess). Degrade gracefully when the binary or API key is
  missing.

## Local skill-flow updates (after the fork works)

Files on this machine (not in this repo):

- `~/.agents/skills/codiff/SKILL.md` + `scripts/open-codiff.mjs` — the handoff
  launcher (desktop/plan/share modes). Add a meat-aware mode or flag.
- `~/.agents/skills/coding/SKILL.md` — §3 "Checkpoint — codiff before code"
  hands plans off via `$codiff plan`. The review/verify phase should gain a
  meat step: pre-process the working diff so the human review checkpoint opens
  on the reading diff by default.
- Meat also fits `adversarial-code-review` / ship-check as a triage input:
  review the kept hunks first, then sweep the elided remainder.

## "Fails to open" bug notes

Reported: Codiff sometimes fails to open from the skill. Not yet reproduced;
leads from reading `~/.agents/skills/codiff/scripts/open-codiff.mjs`:

- The launcher resolves `codiffRoot = resolve(skillRoot, '../../..')` — that
  layout assumes the skill runs from inside the app bundle
  (`Codiff.app/Contents/Resources/app/...`). The copy under
  `~/.agents/skills/codiff` resolves codiffRoot to `~`, so every bundled-CLI
  probe misses and it falls back to bare `codiff` on PATH. Anything wrong with
  the PATH launch (shell env in the agent harness, brew shim, app not
  launching from CLI handoff) surfaces as "fails to open".
- `spawnSync` errors are written to stderr and exit non-zero — when it next
  fails, capture the exact stderr; don't guess.
- Other suspects: Electron single-instance lock when a Codiff window is
  already open in another state; stale `~/.codiff/window-state.json`;
  `CODIFF_COMMAND` env unset where expected.
- Repro attempt: `CODIFF_COMMAND=$(which codiff) node
~/.agents/skills/codiff/scripts/open-codiff.mjs --guide` vs the plain call,
  from inside an agent session.

## First session checklist

1. Read repo `AGENTS.md` and `CONTRIBUTING.md`; get `pnpm install`, `vp check
--fix`, `vpr build`, and the dev app running.
2. Install meat (`go install meat.dev/cmd/meat@latest`), set an API key, run
   `meat -json` on a real commit and study the JSON shape — the schema above
   is inferred from source, not yet observed.
3. Decide the rendering model (kept-hunks-with-expandable-elisions vs separate
   meat tab) against Codiff's actual diff-view code in `web/`.
4. Build the shell-out + JSON parse + viewer layer; command-bar toggle.
5. Reproduce and fix the fails-to-open launcher issue (see notes above).
6. Update the local `codiff` and `coding` skills; keep `upstream/main` merges
   in mind — isolate the meat code (own dir, minimal touches to shared files).

## Status (2026-08-06, branch t3code/project-buildout)

Built and verified in this session:

- `meat -json` observed schema (differs from the inferred design above): flat
  `{smart_diff, summary, elision, input_tokens, output_tokens}`. `smart_diff`
  is unified-diff text whose `@@` headers keep the original full-diff line
  counts and whose elided code appears as `...` placeholder lines; wholly
  elided files are absent.
- `electron/meat.cjs` runner (stdin pipe, login-shell env, not-found UX),
  `settings.meat` config block ({autoPreprocess, binaryPath, model}), the
  `codiff:getReadingDiff` IPC handler, `core/lib/reading-diff.ts` parser, and
  a fourth "Reading" review mode (segmented control + `sidebar-reading`
  command). Synthetic sections are read-only with content-hashed fingerprints.
- The "fails to open" launcher bug: installed skill copies fell back to a bare
  `codiff` PATH lookup that breaks in non-login harness shells. All four
  shipped launchers now probe install locations and resolve bundled resources
  via `getResourceRoot()`; the fix is deployed to `~/.agents/skills/codiff`.
- Adversarially reviewed by codex (3 rounds, final VERDICT: APPROVED) and
  verified live in the built app (happy path, error path, sidebar scroll).

Remaining from the checklist: update the local `codiff`/`coding` skill flows
to pre-process reviews through meat (item 6).
