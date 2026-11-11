# TASKS: Ordered Work Chunks for Claude Code

Do tasks in order. One task = one commit (`T13: agent loop`). Tick the box when the acceptance criteria pass.
Size: **S** under 1h · **M** 1 to 3h · **L** 3h+ (split if it drags).
Spec references (`§n`) point to `docs/SPEC.md`. UI tasks also follow `docs/UI-DESIGN.md`.

---

## Phase 0: Foundation

### - [x] T00 · Monorepo scaffold · S

**Deps:** none
**Do:**

- pnpm workspace with `apps/api`, `apps/web`, `packages/shared`
- TypeScript strict (shared `tsconfig.base.json`), ESLint, Prettier, Vitest at root
- Root scripts from `CLAUDE.md` (stub those not yet implementable)
- `docs/` and `CLAUDE.md` already exist locally. Before the first commit, make sure `.gitignore` lists both, and confirm `git status` does not show them
- Add the provided `.gitignore`, `README.md`, `apps/api/.dev.vars.example` and `apps/web/.env.example` as they are
- Create `docs/PRD.md` (copy of the PRD) and an empty `docs/DECISIONS.md` (local only)
- Pin compatible versions of `zod` and `@hono/zod-openapi` (§0 assumption 5); record in `DECISIONS.md`

**Accept:** `pnpm install && pnpm typecheck && pnpm lint && pnpm test` all pass on the empty scaffold. `git ls-files` contains no `docs/` or `CLAUDE.md` entries.

### - [x] T01 · Shared package · S

**Deps:** T00
**Do:**

- `enums.ts`: `as const` arrays plus types for every enum in §3 (statuses, types, actions, reason codes, etc.)
- `money.ts`: `formatNaira(minor)` (e.g. `₦12,500.00`), `nairaToMinor(n)`, `minorToNaira(minor)`
- `constants.ts`: `SLA_HOURS = 72`, `APP_NAME`, `SLA_AT_RISK_HOURS = 12`

**Accept:** unit tests for money (rounding, negatives, large values).

### - [x] T02 · Worker skeleton and bindings · S

**Deps:** T00
**Do:**

- `wrangler.jsonc` per §2 (D1, R2, KV, Queues producer and consumers, assets, vars, `nodejs_compat`)
- `env.ts` typed from `wrangler types`
- `src/index.ts` exporting `{ fetch, queue }`; `GET /api/v1/health`
- Local dev works with `pnpm --filter api dev`
- Keep `apps/api/.dev.vars.example` in sync with `env.ts`. Whenever a task adds an env var or command, update the example file and the README in the same commit

**Accept:** `curl localhost:8787/api/v1/health` returns `{ ok: true }`. Verify local Queues support; if missing, note it in `DECISIONS.md` and rely on `INVESTIGATE_INLINE`.

---

## Phase 1: Data

### - [x] T03 · Drizzle schema and migrations · M

**Deps:** T02
**Do:** all tables, indexes, and constraints from §3 in `db/schema.ts`; generate migrations; `pnpm db:migrate:local`.
**Accept:** migrations apply cleanly to a fresh local D1; schema test confirms unique `(investigation_id, seq)` and unique `settlements.transaction_id`.

### - [x] T04 · Repositories and config service · M

**Deps:** T03
**Do:**

- Repos per aggregate (`disputes`, `transactions`, `investigations`, `steps`, `actions`, `demoCases`, `metrics`) with typed functions; no SQL in routes
- Config service: read all keys with defaults (§3), validate per key with Zod, KV cache (`config:all`, TTL 30 s), invalidate on write
- `steps` and `actions` repos expose insert and read only (no update/delete)

**Accept:** repo tests against local D1 (or better-sqlite3 in-memory if D1 test setup is heavy); config defaults and cache invalidation tested. Lint test for forbidden `UPDATE`/`DELETE` on audit tables passes.

### - [x] T05 · Seed generator · L

**Deps:** T04
**Do:** deterministic generator and scenarios per §14; `pnpm db:seed`; `demo_cases` rows with expectations; export `seedDatabase(db, { seed })` for reuse by `/demo/reset`.
**Accept:** tests assert invariants: failed-transfer cases have a debit entry and no credit/reversal; duplicate pairs are within the window and ambiguous pairs are not; unauthorised cases have an untrusted device and amount at least 4x typical; legitimate cases have a trusted device and home city; same seed gives identical output; 40 demo cases with the §14 distribution.

---

## Phase 2: API Skeleton

### - [x] T06 · Hono app, middleware, OpenAPI · M

**Deps:** T02
**Do:**

- `createApp()` with `OpenAPIHono`; middleware: request ID, JSON logger, error handler (§12), auth (§11, dev mode only for now)
- `GET /api/v1/openapi.json`; `pnpm openapi:export` writes `apps/api/openapi.json`
- `GET /me`
- `HttpError` helper and shared error schema

**Accept:** validation errors return the standard error shape with details; openapi.json validates; auth dev mode returns `dev@local` admin.

### - [x] T07 · Disputes read endpoints · M

**Deps:** T04, T06
**Do:** `GET /disputes` (filters, sort, pagination per §11), `GET /disputes/{id}`, `GET /disputes/{id}/trace?after_seq`, `GET /disputes/{id}/case-file` (generate JSON on the fly if R2 object is missing).
**Accept:** route tests cover filters, sorting by each allowed field, pagination bounds, 404s, and `after_seq` incremental reads.

### - [x] T08 · Create dispute, metrics, config endpoints · M

**Deps:** T07
**Do:**

- `POST /disputes` (404 and 409 rules; sets `sla_due_at`; enqueue is a stub until T16)
- `GET /metrics` per §13
- `GET/PUT /config` (admin only, per-key validation), `GET /config/ai-profiles`

**Accept:** metrics tested on a fixture dataset (rates, p50/p95, SLA counts); non-admin `PUT /config` returns 403.

---

## Phase 3: AI Core

### - [x] T09 · Provider interface and OpenAI-compatible adapter · M

**Deps:** T06
**Do:** `ai/provider.ts` types, `providers/openai-compatible.ts`, `profiles.ts`, `POST /config/ai-profiles/{name}/test` (§8). Verify the AI Gateway compat URL and model string format against current Cloudflare docs.
**Accept:** adapter tests with mocked `fetch` (success, tool call, malformed arguments, 429 retry then success, timeout, no-key on-prem call omits Authorization).

### - [x] T10 · Mock bank tools · M

**Deps:** T04, T05
**Do:** registry plus the 8 tools in §5 with Zod params, masking, list caps, and output truncation; JSON Schema generation for the model.
**Accept:** per-tool tests against seeded data; masked fields never contain full identifiers; invalid params return `{ ok:false, error }` instead of throwing.

### - [x] T11 · Audit writer and hash chain · S

**Deps:** T04
**Do:** `audit.ts` (`appendStep`, `verifyChain`, `canonicalJson`) per §6.4; `GET /disputes/{id}/verify`.
**Accept:** tamper test: change one stored step's output, `verifyChain` fails at that exact `seq`; fresh chain verifies; concurrent appends produce contiguous `seq`.

### - [x] T12 · Prompt and decision schema · S

**Deps:** T10
**Do:** `prompt.ts` (§6.1), `decision.ts` Zod schema and JSON Schema export (§6.3), `submit_decision` tool definition.
**Accept:** snapshot test of the rendered system prompt; decision schema rejects out-of-range confidence, empty evidence, and unknown enums; customer notes always appear inside `<untrusted>` tags.

### - [x] T13 · Agent loop · L

**Deps:** T09, T10, T11, T12
**Do:** `loop.ts` per §6.2 with a scripted fake provider for tests.
**Accept:** tests for: happy path; invalid `submit_decision` then valid retry; no-tool-call nudge; step-limit fallback decision (`escalate`, confidence 0); provider throw bubbles up; tool message contains the step ID; steps are written in call order; token usage accumulated.

### - [x] T14 · Evidence validator and policy engine · M

**Deps:** T12
**Do:** `evidence.ts` (§7.1), `policy.ts` (§7.2) as pure functions.
**Accept:** one test per policy rule, an all-clear case, multi-reason combinations; every reason code appears in the output when triggered.

### - [x] T15 · Resolution executor and case file · M

**Deps:** T04
**Do:** `executor.ts` (§10) using D1 `batch()`; case file snapshot writer to R2.
**Accept:** each action tested; idempotent on repeat; failure mid-batch leaves no partial writes; R2 object contains the sections listed in §10.

### - [x] T16 · Queue producer, consumer, DLQ, inline mode · L

**Deps:** T13, T14, T15
**Do:** `queue/` per §9; wire `POST /disputes` to enqueue; `INVESTIGATE_INLINE` fallback; DLQ consumer.
**Accept:** integration test with the fake provider: dispute goes `queued → investigating → resolved` for a clean failed-transfer case and `→ awaiting_review` for an unauthorised case; retry on thrown error; after max retries the dispute becomes `failed`; reprocessing a terminal dispute is a no-op.

### - [x] T17 · Analyst action endpoints · M

**Deps:** T16
**Do:** `approve`, `override`, `escalate`, `PATCH message`, `retry` (§4, §11); each writes `analyst_actions`, calls the executor when resolving, refreshes the case file.
**Accept:** state-machine tests including 409 for invalid transitions, idempotent repeats, override requires a reason of at least 10 characters, approve on a reject recommendation yields `rejected`, retry only from `failed`.

### - [x] T18 · Demo endpoints and eval · M

**Deps:** T16, T05
**Do:** `POST /demo/submit`, `GET /demo/eval` (no reset, see D-033) (§11, §14); `pnpm eval` script printing the report.
**Accept:** with the scripted fake provider returning the expected answers, `pnpm eval` reports 100%.

---

## Phase 4: Web Foundation

### - [x] T19 · Web scaffold, tokens, theme · M

**Deps:** T00
**Do:**

- React Router v8 SPA mode, Vite, Tailwind v4, shadcn/ui init (replace its default lucide icons in generated components with `AppIcon` once T22 lands), `@iconify/react`, sonner, cmdk, motion
- Implement the token CSS from `docs/UI-DESIGN.md` §2 (light and dark), Geist fonts, base typography
- Theme provider with system default and persisted toggle (no flash on load)

**Accept:** a token showcase route (`/_dev/tokens`, dev only) renders color swatches, type scale, radii, and shadows in both themes.

### - [x] T20 · Orval, fetcher, query client · S

**Deps:** T06, T19
**Do:** `orval.config.ts` and `app/api/fetcher.ts` per §15; `pnpm --filter web api:generate`; QueryClientProvider with defaults.
**Accept:** generated hooks compile; `ApiError` carries `code` and `message`; a smoke call to `/me` works through the Vite proxy.

### - [x] T21 · App shell and routing · M (UI built on mock data)

**Deps:** T20
**Do:** sidebar (expanded/collapsed), topbar with search trigger, provider pill (reads `/config/ai-profiles`), theme toggle, user menu; route skeletons for all routes in §15; 404 and error boundaries.
**Accept:** keyboard navigable; sidebar collapse persists; provider pill shows kind, model, and data-residency state per UI-DESIGN §4.7.
**Status:** Done. Sidebar collapse persists, provider pill, theme toggle, user menu, 404 and error boundaries are in the shell.

### - [x] T22 · Design system primitives · L

**Deps:** T19
**Do:** `AppIcon` plus the typed semantic map `app/lib/icons.ts`, `pnpm icons:check` and `pnpm icons:build` scripts, and `VITE_ICONS_MODE` api/offline switching (UI-DESIGN §2.5); then `StatusPill`, `TypeBadge`, `ConfidenceMeter`, `SlaRing`, `Money`, `RelativeTime`, `EvidenceChip`, `KpiCard`, `EmptyState`, `Skeleton` variants, `SectionCard`, `SegmentedControl`, `CopyableId` per UI-DESIGN §4.
**Accept:** each has a dev showcase entry with all variants and states; contrast checked for light and dark; `Money` uses tabular numerals; no hardcoded colors; every icon name resolves (`pnpm icons:check` passes); offline mode renders all icons with the network blocked.

---

## Phase 5: Screens

### - [x] T23 · Overview screen · M (UI built on mock data)

**Deps:** T21, T22, T08
**Do:** KPI row (median investigation time, auto-resolution rate, awaiting review, SLA at risk), throughput chart (Recharts), status breakdown, "needs your attention" list, regulatory banner showing the 72h clock context. Per UI-DESIGN §5.2.
**Accept:** loading skeletons, empty state when no data, error state with retry; numbers tween on change.
**Status:** Done. KPI row, 24-hour chart, attention queue and the 72-hour window note, with skeleton, empty and error states.

### - [x] T24 · Cases list · L (UI built on mock data)

**Deps:** T21, T22, T07
**Do:** TanStack Table with server pagination and sorting; filter chips (status, type) and search synced to URL params; columns per UI-DESIGN §5.3; shimmer on `investigating` rows; live polling per §15; density toggle.
**Accept:** shareable filtered URLs; keyboard row navigation (arrow keys, Enter opens case); polling stops when no active rows; empty and error states.
**Status:** Done. Filters and search sync to the URL, server sort, density toggle, polling, and arrow or j/k row navigation.

### - [x] T25 · Case detail: layout, summary, decision card · L (UI built on mock data)

**Deps:** T24
**Do:** three-column layout per UI-DESIGN §5.4; header (id, status, SLA ring), transaction and customer summary, decision card (outcome, animated confidence meter, classified type, recommended action, policy reasons as readable chips, model and profile footer).
**Accept:** works for every status; policy reason codes mapped to human sentences; responsive down to tablet.
**Status:** Done. Case detail has the decision card, summary and trace panels.

### - [x] T26 · Trace timeline with live polling · L (UI built on mock data)

**Deps:** T25, T07
**Do:** timeline of agent steps (model turn, tool call, result) with tool icons, durations, expandable JSON (mono), progressive reveal animation as steps arrive via `after_seq` polling, "thinking" indicator while running, `EvidenceChip` citations that scroll to and highlight the cited step, integrity badge from `/verify`.
**Accept:** steps stream in without full re-render flicker; completed investigations load instantly; chips highlight the correct step; verify badge shows verified and broken states.
**Status:** Done. The trace polls with `after_seq` until the investigation finishes, with the integrity badge from `/verify`.

### - [x] T27 · Analyst actions and message editor · M (UI built on mock data)

**Deps:** T25, T17
**Do:** approve, override (action select + required reason), escalate dialogs; editable customer message draft with save; optimistic status updates with rollback on error; toasts; disabled states with reasons when actions are invalid for the status.
**Accept:** each action reflected immediately; 409 errors surface a clear message; keyboard shortcuts (`A` approve, `O` override, `E` escalate) when focus is not in an input.
**Status:** Done. `O` opens the override dialog, `E` escalates, and `A` opens the approval queue, where approving still asks for confirmation. They are ignored while typing or inside a dialog.

### - [x] T28 · Settings screen · M (UI built on mock data)

**Deps:** T21, T08, T09
**Do:** AI profile segmented control (Hosted / On-premise) with test-connection button and confirmation when switching to hosted; policy form (confidence threshold slider, value cap, execution mode, step limit); admin-only editing with read-only view for others. Per UI-DESIGN §5.6.
**Accept:** changes persist and show in the topbar pill; test connection shows latency or a readable error; validation errors inline.
**Status:** Done. The AI profile switch with a test button is in Settings. The old policy form moved to case type rules and the safety controls (K07, X03).

### - [x] T29 · Audit screen · S (UI built on mock data)

**Deps:** T21, T11
**Do:** table of recent investigations and analyst actions; per-row "Verify chain" action showing verified/broken; download case file JSON.
**Accept:** verify result shown inline; download produces the R2 snapshot.
**Status:** Done. Per-row verify and case file download.

### - [x] T30 · Demo controls · S (UI built on mock data)

**Deps:** T24, T18
**Do:** admin-only drawer: submit N random demo disputes, submit all, run eval summary; visible only when the user is admin.
**Accept:** submitting cases makes rows appear in the queue and process live.
**Status:** Closed, not built. The demo controls went with the in-app demo (D-109).

### - [x] T31 · Command palette · S (UI built on mock data)

**Deps:** T24
**Do:** `⌘K` palette (cmdk): navigate to screens, search disputes by id/reference, switch theme, switch AI profile (admin).
**Accept:** fully keyboard operable; results appear within 150 ms for local data.
**Status:** Done. The palette has navigation, actions (theme, AI profile) and case search.

---

## Phase 6: Hardening and Delivery

### - [x] T32 · Cloudflare Access JWT verification · M

**Deps:** T06
**Do:** `AUTH_MODE=access` per §11 with JWKS caching.
**Accept:** unit tests with generated key pairs: valid token, wrong audience, expired, bad signature, missing header; documented setup steps in README.

### - [x] T33 · On-premise model path · M

**Deps:** T09
**Do:** README section: run a local model with Ollama or vLLM, expose via Cloudflare Tunnel, create the `onprem` profile; confirm tool calling works with the chosen model on the five scenario types; record results (model, accuracy, time) in `DECISIONS.md`.
**Accept:** `pnpm eval --profile onprem` runs end to end; swapping profiles in Settings changes the model recorded on new investigations without redeploy.
**Status:** Done as far as it can be. The README has the Ollama steps and D-047 records the on-premise results. `pnpm eval --profile onprem` no longer exists (D-109); see K10.

### - [x] T34 · Build and deploy · M

**Deps:** T21
**Do:** `pnpm deploy` builds the web app and deploys the Worker with static assets; verify `run_worker_first` for `/api/*` and SPA fallback; set secrets; run migrations remotely; production build uses `VITE_ICONS_MODE=offline` so there are no runtime calls to the Iconify API.
**Accept:** deployed URL serves the app and API from one origin behind Access; deep links like `/cases/dsp_...` load.
**Status:** Closed. Replaced by Z05 in `docs/tasks/dara.md`.

### - [x] T35 · API smoke test · S

**Deps:** T18
**Do:** script and CI-able test: inline mode with a scripted provider, submit 5 demo cases, assert expected terminal states and chain validity.
**Accept:** passes locally in under 60 s.
**Status:** Covered by `apps/api/src/e2e.test.ts`, which runs a scripted provider from a new tenant to an offline-verified proof in CI.

### - [x] T36 · Polish and accessibility pass · M

**Deps:** T23 to T31
**Do:** run the Design QA checklist (UI-DESIGN §10): focus rings, contrast, reduced motion, empty/error states, copy review, keyboard flows, dark mode parity, layout at 1280, 1440, and tablet widths.
**Accept:** checklist fully ticked; Lighthouse accessibility score of 95 or more on Overview, Cases, and Case detail.
**Status:** Done for accessibility. Lighthouse scores 100 on Overview, Cases and Case detail, in light and dark, after fixing heading order, a popover trigger's ARIA, filter tabs pointing at no panel, and white-on-orange primary buttons (the light-theme button text is now the navy `--accent-contrast`, as dark mode already did). The design QA checklist named in the task is not in `docs/`, so the rest of it was not ticked.

### - [x] T37 · Demo script and README · S

**Deps:** T34
**Do:** run the committed `README.md` steps on a clean clone and fix any drift (rule 17 in `CLAUDE.md`: plain human voice, no mention of AI tooling, `CLAUDE.md` or `docs/`); add a simple architecture diagram to the README; write the 3-minute run of show in `docs/DEMO.md` (local only): queue, batch run, auto-resolved failed transfer, escalated unauthorised payment, model swap hosted to on-prem, audit verify, metrics.
**Accept:** a new machine can go from clone to running demo using only the README.
**Status:** Done. The README steps were run on a fresh clone, which found two gaps that are now fixed: missing sign-in settings in the example, and `pnpm dev` failing until the web app was built. The README has an architecture diagram, and the run of show is in `docs/DEMO.md` (local only, in `.gitignore`), written for a real client rather than the removed demo.

---

## Kickoff Prompts

**Session start (every time):**

> Read CLAUDE.md, then docs/TASKS.md. Continue with the first unchecked task. Read the SPEC sections it cites, implement it, run typecheck/lint/test, tick the box, and commit. Stop after the task and summarize what changed and any deviations recorded in DECISIONS.md.

**Phase kickoffs:**

- **Phase 0 to 2:** "Do T00 through T08 sequentially. Commit after each. Stop if any acceptance criterion fails and tell me why."
- **Phase 3:** "Do T09 through T18. The agent loop must be fully tested with a scripted fake provider before touching a real model."
- **Phase 4 and 5:** "Do T19 through T31. Follow docs/UI-DESIGN.md exactly: tokens only, all states, keyboard accessible. Show me screenshots or a description of each screen when done."
- **Phase 6:** "Do T32 through T37, then run the Design QA checklist and report gaps."
