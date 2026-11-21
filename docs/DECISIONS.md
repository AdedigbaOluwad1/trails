# DECISIONS

Shared with the team. An entry is added whenever the build deviates from the spec, picks between ambiguous options, or adds a dependency. Newest entries at the bottom.

Older entries cite `SPEC §n` and task IDs such as `T13`. The spec and the task lists are finished and have been removed, so read those references as history.

Format:

```
## D-0XX · Short title
Date · Task (T..)
Decision: what was chosen.
Why: one or two lines.
Impact: files, specs or tasks affected.
```

---

## D-001 · Rejections always need analyst confirmation

Date: before build · Spec §0, §7
Decision: the agent can recommend a rejection, but the policy engine always routes it to an analyst. There is no auto-reject in the MVP.
Why: safer for customers and stricter than the original product brief.
Impact: policy rule `rejection_needs_confirmation`; approve on a reject recommendation yields `rejected`.

## D-002 · One Worker serves the API and the dashboard

Date: before build · Spec §0, §2
Decision: static assets and `/api/*` are served by a single Worker, so there is no CORS.
Why: simpler deploy, one origin behind Cloudflare Access.
Impact: assets config in `wrangler.jsonc`. Fallback if `run_worker_first` misbehaves: two deployments plus CORS.

## D-003 · Polling instead of WebSockets or SSE

Date: before build · Spec §0, §15
Decision: TanStack Query polling drives the live queue and the reasoning trace.
Why: least moving parts for the MVP. Trace lag is at most about 1.5 seconds.

## D-004 · Hash-chained audit steps

Date: before build · Spec §6.4
Decision: each agent step stores the hash of the previous step, so tampering is detectable.
Why: "append-only" alone is not verifiable. Wording everywhere says tamper-evident, never "cannot be edited".

## D-005 · Provider layer speaks OpenAI-compatible only

Date: before build · Spec §8
Decision: one adapter covers hosted models (through Cloudflare AI Gateway) and on-premise servers (Ollama, vLLM).
Why: keeps the agent model-agnostic with the least code.
Impact: provider-specific code is not allowed outside `apps/api/src/ai/`.

## D-006 · API schemas live in the API app, not in `packages/shared`

Date: before build · Spec §1, CLAUDE.md rule 3
Decision: Zod schemas use the `z` re-exported by `@hono/zod-openapi`. `packages/shared` holds enums, constants and money helpers only.
Why: avoids having two Zod instances. The web app gets its types from Orval.

## D-007 · On-premise scope in the MVP

Date: before build · Spec §8, §17
Decision: the on-premise story in the MVP is the AI model running inside the bank's network, reached over a tunnel. Case data still lives in Cloudflare (D1, R2, Queues, KV).
Why: those bindings do not exist on Node. A fully in-house deployment needs storage and queue adapters, which are out of scope for the MVP.
Impact: the pitch and README must say "the model runs in-house", not "nothing leaves the building". A full in-house package is a post-MVP item.
Superseded by D-127 for regulated tenants.

## D-008 · Turborepo for task orchestration

Date: 2026-10-10 · T00
Decision: added `turbo` (not in the original stack) to run `dev`, `build`, `typecheck` and `test` across workspaces. `lint` and `format` run once from the root with ESLint and Prettier.
Why: requested by the user; gives task caching and dependency-ordered builds across `apps/*` and `packages/*`.
Impact: root `turbo.json` uses `tasks`. `agentGuidance` is set to `false` so turbo stops generating an `AGENTS.md`. `devEngines.packageManager` is pinned to `^11.25.0` because turbo requires a single-major range.

## D-009 · TypeScript pinned to 6.x

Date: 2026-10-10 · T00
Decision: `typescript@^6` instead of 7.
Why: `typescript-eslint@8.71` throws at startup on TS 7.0. Revisit when typescript-eslint supports TS 7.1 or later.
Impact: root devDependencies only.

## D-010 · Env example files and unimplemented root scripts

Date: 2026-10-10 · T00
Decision: `apps/api/.dev.vars.example` and `apps/web/.env.example` were written with blank values. The real `.dev.vars` and `.env` were moved from the repo root into `apps/api` and `apps/web`. Root scripts not yet implementable (`db:migrate:local`, `db:seed`, `openapi:export`, `eval`, `deploy`) are stubs that print a message.
Why: Wrangler and Vite read env files from the app directory. T00 allows stubs.
Impact: later tasks replace the stubs.

## D-011 · APP_NAME is "Resolve"

Date: 2026-10-10 · T01
Decision: `APP_NAME = 'Resolve'` instead of the spec placeholder "Dispute Agent".
Why: the README and repo already use Resolve. One constant, easy to change.

## D-012 · React Router v8 and latest versions across the stack

Date: 2026-10-10 · T19
Decision: use React Router v8 (current release) instead of v7, and install the latest release of every package. CLAUDE.md, SPEC §0 and §15, and TASKS T19 now say v8.
Why: requested by the user. The v8 upgrade guide lists no SPA mode changes. Framework mode needs Node 22.22 or newer, Vite 7 or newer and React 19.2.7 or newer, all satisfied.
Impact: apps/web. TypeScript stays on 6.x (D-009) because typescript-eslint does not support 7 yet.

## D-013 · Web scaffold details (T19)

Date: 2026-10-10 · T19
Decision: (1) Geist fonts come from `@fontsource-variable/geist` and `@fontsource-variable/geist-mono` so they are bundled and work offline. (2) `html` keeps the 16px root and `body` sets 14px/22px, so Tailwind's 4px spacing scale stays exact (a 14px root would make 1 unit 3.5px). (3) Added an `--accent-contrast` token for text on accent fills (white in light, near-black in dark) so shadcn's `primary-foreground` meets contrast. (4) Type scale is exposed as `text-display`, `text-kpi`, `text-h1` to `text-h3`, `text-body`, `text-small`, `text-caption`, `text-code`. (5) `components.json` keeps `iconLibrary: lucide` until T22 swaps generated icons for `AppIcon`; no lucide package is installed yet. (6) The dev-only tokens route is registered in `routes.ts` only when `NODE_ENV` is not production.
Why: offline/on-premise builds, exact grid, accessible contrast.
Impact: apps/web/app/styles/tokens.css, app/lib/theme.tsx.

## D-014 · Icon layer (T22, part 1)

Date: 2026-10-10 · T22
Decision: added `@iconify-json/hugeicons` as a devDependency (source for the offline bundle and `icons:check`). `app/lib/icons.generated.ts` is generated by `icons:build`, committed, and excluded from Prettier and ESLint. In offline mode Vite aliases `~/components/icon-renderer` to `icon-renderer.offline.tsx`, so the online Iconify component (and its API client) is not in the bundle at all. `icons:check` verifies each name against the Iconify API, the local set, and the offline bundle.
Why: UI-DESIGN §2.5 requires no runtime network calls offline. Verified by grepping a production build: no `api.iconify.design` offline, present in api mode.
Impact: apps/web/app/components/app-icon.tsx, icon-renderer*.tsx, app/lib/icons.ts, scripts/. T22 is not ticked yet; the components half is still open.

## D-015 · /design route is the audit surface (T22)

Date: 2026-10-10 · T22
Decision: `/design` is a normal route (also in production builds) showing every token and component, with a Single / Side by side switch that renders each specimen in forced light and dark panels (`.light` and `.dark` token scopes). Charts are hand-built SVG on the tokens, with no chart library. Added `--ai-from` and `--ai-to` so the AI gradient stops are tokens. No tests written for these components yet, by request.
Why: user wants to audit and iterate the design system visually before building screens.
Impact: apps/web/app/design/_, app/components/ui/_. Remove or gate the route before a customer-facing deploy.

## D-016 · radix-ui for overlays and form controls (T22, batch 2)

Date: 2026-10-10 · T22
Decision: added `radix-ui` (the primitive set shadcn/ui is built on) for Tooltip, Dialog, Popover, Tabs, Switch, Slider and RadioGroup. Components are hand-written wrappers in `app/components/ui/` that use design tokens only. The cases table on `/design` is plain semantic HTML; TanStack Table arrives with T24.
Why: focus trapping, Esc handling, keyboard behaviour and ARIA come for free and are already part of the stack through shadcn/ui.
Impact: apps/web dependencies.

## D-017 · Root font size 95%, spacing pinned to 4px

Date: 2026-10-10 · T22
Decision: `html { font-size: 95% }` scales all rem-based type (body 14px becomes 13.3px) and `--spacing: 4px` is set in the Tailwind theme so spacing, heights and widths stay on the exact 4px grid regardless of root size.
Why: user wants slightly smaller type. Scaling the root alone would also shrink the spacing scale to 3.8px and break tuned heights. Supersedes the 16px-root note in D-013.
Impact: apps/web/app/styles/tokens.css. Fixed-px items (icons, SVG charts, radii) are unchanged.

## D-018 · /design and /brand are dev-only; brand mark built as vector

Date: 2026-10-10 · T22
Decision: `/design`, `/brand`, `/_dev/tokens` and `/_dev/icons` are registered in `routes.ts` only when `NODE_ENV` is not production. A production build contains none of their code, so the URLs 404. This supersedes the production note in D-015. The brand mark is hand-built SVG (`app/components/brand-mark.tsx`): a single stroke of weight 6 on a 64 unit grid, stem plus semicircular bowl that returns to the stem, then a 45 degree leg, with flat terminal cuts. A first attempt (ring with a tail) read as a Q or magnifying glass and was dropped.
Why: user asked for dev-only pages. The brief forbids a magnifier read and asks for an R made from one line.
Impact: palette (violet UI vs red and navy deck) is still open; the lockup puts an R mark beside a wordmark that starts with R, which doubles the letter. App shell, loading screen and favicon still use the sparkle tile until the mark is approved.

## D-019 · Brand mark is E · Slice

Date: 2026-10-10 · T22
Decision: the Resolve mark is the Slice: a disc (radius 22 on a 64 unit grid) cut by a 4 unit horizontal gap, with the top half shifted right and the bottom half shifted left by 5. It lives in `app/components/brand-mark.tsx` as `BrandMark` and `BrandTile` (accent tile, mark at 72% of the tile). It replaces the placeholder sparkle in the sidebar and the loading screen, and `apps/web/public/favicon.svg` is the favicon. Supersedes the R mark described in D-018. Concepts B, D, F and G stay on `/brand` for the record.
Why: chosen by the user after the concepts board. Reads cleanly from 16px to 128px and avoids the shield, check and magnifier clichés.
Impact: the favicon uses fixed hex values (`#5b4bff` tile, white mark) because a static asset cannot read CSS variables. In dark theme the in-app tile uses the accent-contrast token for the mark, so it is near-black on the lighter violet. The palette decision (violet vs the deck's red and navy) is still open.

## D-020 · Loading animation runs on the logo halves

Date: 2026-10-10 · T22
Decision: the app loading screen no longer uses the gradient ring. The two halves of the Slice animate in CSS: they slide past each other, close into a whole disc, hold briefly, then separate mirrored, alternating every 1.6 s. Reduced motion shows the static mark. The motion is pure CSS (`slice-half-top`, `slice-half-bottom` in `tokens.css`) so it works before any script runs.
Why: user asked for the animation to live on the logo itself, which also says "two records settling" in the product's own terms.
Impact: `BrandMark` and `BrandTile` take an `animated` prop. `loader-ring` and `loader-glow` removed.

## D-021 · Contrast fixes and control-border token (T22 close-out)

Date: 2026-10-10 · T22
Decision: a contrast script over the real token values found failures. Light-mode status colors were darkened slightly so labels on their tinted backgrounds reach 4.5:1: `--success` #138a4b to #117c44, `--warning` #b25e09 to #a95909, `--danger` #d12f3a to #c92d38. A new `--control-border` token (#888892 light, #666673 dark, at least 3:1 on surfaces) is used for the boundaries of inputs, textareas, selects and radios; `--border-strong` stays a decorative hairline. Dark mode needed no color changes. After this every tested pair passes in both themes.
Why: T22 acceptance requires contrast checked in both themes. Darkening `--border-strong` globally would have made every outlined chip and button heavy.
Impact: tokens.css, field.tsx, select.tsx, form-controls.tsx. Not covered by the check: chart series colors, text over gradients, switch track in the off state, disabled states.

## D-022 · Screens are built on a mock API layer first

Date: 2026-10-10 · T21, T23 to T31
Decision: screens are built against `apps/web/app/mocks/` (`api.ts`, `store.ts`, `scenarios.ts`, `hooks.ts`, `types.ts`) instead of the real API. The mock follows the SPEC §11 request and response shapes, has latency, a seeded in-memory database, a state machine with 409 errors, and time-driven investigations (queued to investigating to decided, one step every 1.4 s) so polling and live traces behave like production. Screens import data only from `~/mocks/hooks`. Web types currently come from `mocks/types.ts` (a hand-written copy of the API shapes), which deviates from CLAUDE.md rule 3 until Orval exists.
Why: the API (T02 to T18) is not built yet and the UI has been the focus. The mock keeps the work swappable: when Orval hooks exist, each screen changes its import and `mocks/` is deleted.
Impact: added `@tanstack/react-query` and `@tanstack/react-table` (both in the stack). `apps/web/app/mocks/*` is temporary. T20 (Orval) and the unticked T21 acceptance (provider pill from `/config/ai-profiles`) are still open. The mock policy in `store.ts` is a rough copy of SPEC §7 and is not the real engine.

## D-023 · Simulated bank sign-in and /dashboard gating

Date: 2026-10-10 · T21
Decision: `/` is a sign-in screen and the whole app lives under `/dashboard/*`, guarded by a `clientLoader` on the shell route that redirects to `/` when there is no session. Sign-in is simulated the way bank staff tools work: staff ID, then a 6-digit token code, or single sign-on. The session is a localStorage entry in `mocks/session.ts` with a two-person staff directory (admin and analyst); sign out clears it and the query cache. In development, `/?as=<staffId>` signs in directly (compiled out of production builds).
Why: staff at a bank do not sign in with email and password, and unauthenticated users should never reach case data.
Impact: this replaces the SPEC auth model only in the mock. Real authentication is Cloudflare Access (SPEC §11, T32): the login screen will become a landing page that hands off to Access, and `/me` will come from the verified JWT. `MeResponse` now carries `name`, `staff_id` and a sign-in method for the user tray.

## D-024 · Cases table stays a custom semantic table (no TanStack Table)

Date: 2026-10-10 · T24
Decision: the cases list uses the custom `CasesTable` (semantic `<table>`, roving-focus rows, URL-driven sort, filter and pagination) instead of TanStack Table. `@tanstack/react-table` was installed and then removed.
Why: sorting, filtering and paging are all server-side (URL params into the API), so the library would only add column-definition ceremony. TanStack Table v9 is a new plugin-based API; `useLegacyTable` exists but adds a compatibility layer for no gain. Revisit if client-side grouping or column visibility is needed.
Impact: T24 says "TanStack Table"; the acceptance criteria (shareable URLs, keyboard navigation, polling stop, empty and error states) are met without it.

## D-025 · Case detail switches to tabs below 1280px

Date: 2026-10-10 · T25 to T27
Decision: the three-column case detail (summary, investigation, evidence) is used from 1280px viewport width; below that it becomes tabs (Summary, Investigation, Evidence). UI-DESIGN §9 says 1100px, but that assumes the sidebar auto-collapses under 1280px, which is not built; with the 248px sidebar, three columns under 1280px leave the centre column too narrow for the trace.
Why: keep the reasoning trace readable.
Impact: `routes/case-detail.tsx` (`useMediaQuery('(min-width: 1280px)')`). Revisit if the sidebar gains auto-collapse.

## D-026 · Desktop-only: 1024px minimum, 90% zoom below 1200px

Date: 2026-10-10 · T36
Decision: the app is for bank desktops. Below 1024px viewport width a full-screen "Use a larger screen" message replaces the app (CSS-only switch via `.app-root` and `.screen-too-small`, so there is no flash; the app stays mounted underneath). From 1024 to 1199px the app renders at 90% using CSS `zoom` on `.app-root`. Floating panels (popover, tooltip, dialog, sheet, command palette, toasts) are portaled outside `.app-root`, so each applies the same zoom to its own content (`ui-zoom`); zooming `body` made Radix popper panels land 100px off their triggers. Below 1280px the sidebar is forced to its collapsed 72px form, and case detail keeps three columns down to 1100px and uses tabs below that. Viewport-height layouts use `h-app` and `min-h-app` (`100dvh / zoom`).
Why: requested by the user; this is what keeps three-column case detail and wide tables readable at 1024.
Impact: supersedes the 1280px threshold in D-025. Tailwind breakpoints still evaluate against the real viewport, so layouts that should be wide at 1024 to 1199 use `lg:` instead of `xl:`. Verified at 1024, 1100, 1199, 1200, 1279, 1280 and 1440 on every dashboard screen: no horizontal scroll, and popover, user tray, tooltip, palette and drawer positions measured against their triggers.

## D-027 · Roles and the team live in the app (admin, analyst, viewer)

Date: 2026-10-10 · beyond the task list
Decision: three roles, managed in the app by admins on a Team screen: admin (everything), analyst (act on cases), viewer (read-only, audit visible). Staff are invited with a name, email, staff ID and role; the first sign-in activates them; suspending blocks sign-in and ends the session on the next request. Admins cannot change or suspend themselves, and the last active admin cannot be removed. Access changes are recorded in an append-only access log shown in Audit. The rules are one shared pure module (`@resolve/shared` permissions, unit tested) so the API and web agree. Specified in SPEC §18.
Why: requested by the user. With Cloudflare Access alone there is no staff list, no suspension, no read-only role and no record of who can do what, which a bank will ask for.
Impact: mock data in `mocks/staff.ts` (persisted in localStorage so invites survive reload) enforces permissions on every mock API call the way the real API must. `ADMIN_EMAILS` shrinks to bootstrapping the first admin. Web types remain hand-written under D-022 until Orval exists.

## D-028 · Worker skeleton (T02)

Date: 2026-10-10 · T02
Decision: `wrangler.jsonc` uses placeholder D1/KV ids (real ids are set at deploy time); local dev needs none. `worker-configuration.d.ts` is generated by `pnpm --filter api types` and committed, excluded from ESLint and Prettier. `AppEnv` in `env.ts` extends the generated `Env` with the `AI_KEY_*` secrets. pnpm `allowBuilds` enables esbuild and workerd postinstall. The queue handler only acks until T16. Queue bindings load under `wrangler dev` with the local queue; `INVESTIGATE_INLINE=true` remains the default fallback.
Why: keeps typecheck working without a Cloudflare account.
Impact: apps/api/wrangler.jsonc, apps/api/src/env.ts, pnpm-workspace.yaml.

## D-029 · Drizzle on the stable 0.45 line; better-sqlite3 for schema tests (T03)

Date: 2026-10-10 · T03
Decision: drizzle-orm 0.45.4 and drizzle-kit 0.31 (stable) instead of the `@rc` tag the Drizzle D1 guide shows. Migrations are generated into `src/db/migrations` and applied with `wrangler d1 migrations apply DB --local`, so drizzle-kit needs no Cloudflare credentials. `better-sqlite3` (dev only, native build allowed in `pnpm-workspace.yaml`) runs the migration SQL in memory for schema tests. Enum columns reuse the arrays from `@resolve/shared`. Staff and access-event tables from D-027 are not in this schema; the team lives in the app on mock data for now.
Why: stable release for a hackathon MVP; no heavy D1 test pool setup.
Impact: apps/api/src/db/, drizzle.config.ts, root `db:migrate:local`.

## D-030 · Repos, config cache and ids (T04)

Date: 2026-10-10 · T04
Decision: `zod` 4.6.5 and `@hono/zod-openapi` 1.6.3 are pinned exactly (peer range `zod ^4`); config key schemas already use the re-exported `z`. Repos take a `Db` typed as `BaseSQLiteDatabase<'sync' | 'async'>` so the same code runs on D1 and on better-sqlite3 in tests. The config cache stores `cachedAt` inside the KV value and treats it as stale after 30 s, because KV `expirationTtl` has a 60 s minimum; the entry itself expires at 60 s. IDs are prefix plus a ULID built in `db/ids.ts` with WebCrypto (no `ulid` dependency). The metrics repo returns raw aggregates; rates and percentiles are computed in T08. `steps` and `actions` repos export only insert and read; `audit-append-only.test.ts` greps app code for UPDATE/DELETE on those tables.
Why: avoids a new dependency and keeps the 30 s cache semantics from the spec.
Impact: apps/api/src/db/repos/_, apps/api/src/config/_, apps/api/src/db/ids.ts.

## D-031 · Seed generator (T05)

Date: 2026-10-10 · T05
Decision: `generateSeed({ seed, now })` is pure and deterministic (mulberry32 PRNG, seeded ULIDs); `insertSeed` chunks rows to the 100 bound-parameter limit per statement (verified in D1 limits docs) and sends them with `db.batch` in groups of 50 statements, falling back to sequential awaits on better-sqlite3. `pnpm db:seed` runs `src/seed/run.ts` through `tsx` and Wrangler's `getPlatformProxy`, so it writes to the same local D1 state as `wrangler dev`; it skips if customers already exist. `tsx` is a new dev dependency, for running the TypeScript seed script in Node. Ambiguous duplicate pairs are expected to classify as `legitimate_transaction`. One unauthorised note contains an injection attempt on purpose, to exercise rule 7. Background spend is 8 transactions per customer (about 384 in total including scenarios).
Open conflict for T18: `/demo/reset` must wipe tables including `agent_steps` and `analyst_actions`, which the append-only rule and its grep test forbid. `seedDatabase` is insert-only; the wipe is not implemented yet and needs a decision (an explicit, narrow exemption for demo reset, or reset by recreating the database).
Impact: apps/api/src/seed/*, root and api `db:seed` scripts.

## D-032 · Hono app, middleware and OpenAPI (T06)

Date: 2026-10-10 · T06
Decision: `createApp()` is an `OpenAPIHono` with a shared `defaultHook` that returns the standard error shape (`validation_error`, `details: [{ in, path, message }]`). Error bodies add `request_id` inside `error`. Routers are built with `createRouter()` and mounted at `/api/v1`, so the exported document has full `/api/v1/...` paths. The document is OpenAPI 3.1 (`doc31`) and `pnpm openapi:export` writes `apps/api/openapi.json`; a test fails when the committed file drifts from the generated one. Auth: `AUTH_MODE=dev` signs in `dev@local` (admin); any other mode returns 401 until T32. `/health` and `/openapi.json` are public. `requirePermission(permission)` uses `can()` from the shared package, so `PUT /config` and the analyst actions can return 403 for non-admins in T08 and T17. `/me` returns `{ email, role }` for now (name and staff_id arrive with the staff table, §18). OpenAPI validity is checked structurally (version, summaries, tags, responses, no dangling refs) rather than with a validator package, to avoid another dependency.
Risk: `wrangler.jsonc` defaults `AUTH_MODE` to `dev`. Deploy (T34) must set `AUTH_MODE=access` or the deployed API is open.
Impact: apps/api/src/{app,errors,types}.ts, middleware/_, routes/_, scripts/export-openapi.ts, apps/api/openapi.json.

## D-033 · No in-app demo reset; CLI seeding instead (resolves D-031 conflict)

Date: 2026-10-10 · T05/T06 follow-up
Decision: `POST /demo/reset` is dropped. Rule 8 stays absolute: no UPDATE or DELETE on `agent_steps` or `analyst_actions` anywhere in app code, no exemptions. Local start-over is `pnpm db:reset:local` (clears `.wrangler/state`, migrates, seeds). A deployed database is seeded once with `pnpm --filter api db:seed:sql` plus `wrangler d1 execute --remote --file`; starting over means recreating the remote database. The seed SQL is rendered through a drizzle sqlite-proxy that captures statements, so it shares the same generator and chunking as `db:seed`. The web demo drawer's Reset section and its mock are removed. `tsx` kept as a dev dependency (confirmed).
Also: `wrangler.jsonc` now defaults `AUTH_MODE` to `access` and `ADMIN_EMAILS` to empty, so a deploy fails closed; local use sets `AUTH_MODE=dev` in `.dev.vars`. D1 `database_name` is `resolve-db` to match the README.
Impact: T18 drops `/demo/reset` and its acceptance line about restoring seeded state; T30 drops the reset action. SPEC §11 and §14 mention reset and are superseded by this entry.

## D-034 · Disputes read endpoints (T07)

Date: 2026-10-10 · T07
Decision: response shapes follow `apps/web/app/mocks/types.ts` (snake_case) so wiring the UI is a swap. `createApp({ db })` accepts an injected `Db` for route tests; production builds it from `env.DB` per request. Reads require `cases.view`. List filters `status` and `type` accept one value or repeated keys; page and pageSize are validated (400 outside 1.. and 1..100), not clamped. Case file is served from R2 `cases/{id}/case-file.json` when present, otherwise generated; `chain_verification` is `null` until T11 provides `verifyChain`. `GET /disputes/{id}/verify` belongs to T11 and is not in T07.
Deviations from the UI mock, to settle at wire-in: trace steps return raw `input`/`output` plus a generic `title` and `summary` instead of a per-tool `details` map; `provider_kind` is nullable (derived from `AI_PROFILES`, null if the profile is unknown); `sort` accepts only the four spec fields (`created_at`, `sla_due_at`, `amount_minor`, `confidence`), so the mock's `updated_at` and `priority` sorts are not available.
Impact: apps/api/src/{schemas,presenters,services,routes/disputes.ts}, openapi.json.

## D-035 · Create dispute, metrics, config endpoints (T08)

Date: 2026-10-10 · T08
Decision: `POST /disputes` needs `cases.act` (viewers get 403), returns 201 with the dispute summary, copies amount and customer from the transaction, sets `sla_due_at = now + 72 h`, and answers 409 `dispute_exists` (with the existing `dispute_id`) while a dispute that is not resolved or rejected exists for the transaction. The enqueue call is a no-op stub in `queue/producer.ts` until T16. Two concurrent creates can both pass the check; a partial unique index on open disputes would close that and is not added yet.
`GET /config` returns the spec's dotted keys (`policy.confidence_threshold`, ...), not the mock's short `PolicyConfig`. `PUT /config` takes a strict partial of those keys, needs `settings.edit`, rejects an `ai.active_profile` that is not in `AI_PROFILES`, and writes `updated_by`. `GET /config/ai-profiles` never returns keys or base URLs. The UI will need to map its settings form to the dotted keys at wire-in.
Metrics follow §13 plus two fields the UI mock already uses: `outcomes_by_type` and `oldest_review_at`. `throughput_by_hour` has 24 entries, `hour` 0 to 23 where 23 is the current clock hour. `review_rate` = (awaiting_review + escalated + analyst-closed) / finished investigations. `auto_resolution_rate` and `override_rate` use analyst and agent closed disputes as denominators. Percentiles are nearest-rank in JS.
Also: `ai/profiles.ts` now parses `AI_PROFILES` once (T09 will add active-profile resolution), and `createApp({ devUser })` lets tests act as analyst or viewer in dev auth mode.
Impact: routes/{disputes,metrics,config}.ts, services/metrics.ts, schemas/{config,metrics}.ts, ai/profiles.ts, queue/producer.ts, openapi.json.

## D-036 · Provider layer (T09)

Date: 2026-10-10 · T09
Decision: one OpenAI-compatible adapter (`ai/providers/openai-compatible.ts`) using `fetch`, 60 s timeout, 2 retries with exponential backoff (500 ms, 1 s) on 429, 5xx, network errors and timeouts, `Retry-After` honoured and capped at 10 s. Client errors (4xx other than 429) are not retried. Malformed tool arguments come back as `{ __parse_error: true, raw }`; code fences are stripped. Error messages redact the API key and gateway token and are capped at 200 characters. `cf-aig-authorization` is sent only for profiles of kind `hosted`, so the gateway token never goes to an on-prem server. `AI_KEY_<NAME>` uses the upper-cased profile name with non-alphanumerics turned into underscores. `POST /config/ai-profiles/{name}/test` needs `settings.edit`, always answers 200 with `ok` true or false (404 only for an unknown profile) and uses a 15 s timeout.
Verified against current Cloudflare docs: AI Gateway compat base URL `https://gateway.ai.cloudflare.com/v1/{account_id}/{gateway_id}/compat`, model `{provider}/{model}`, provider key as bearer, `cf-aig-authorization: Bearer ...` when the gateway is authenticated. Cloudflare marks `/compat/chat/completions` deprecated for plain chat completions but says it keeps working; the OpenAI-compatible REST endpoint `https://api.cloudflare.com/client/v4/accounts/{id}/ai/v1` is the recommended alternative and needs only a different `base_url` in the profile, no code change.
Impact: apps/api/src/ai/*, routes/config.ts, openapi.json.

## D-037 · Mock bank tools (T10)

Date: 2026-10-10 · T10
Decision: eight tools in `agent/tools/` (one file each) behind `runTool(ctx, name, args)` and `toolDefs()`; `submit_decision` is added by the agent loop (T12/T13). Every call returns `{ ok: true, data } | { ok: false, error }` and never throws: unknown tool, unparseable arguments (`__parse_error`), Zod failures and tool errors all become readable messages; unexpected errors become a generic message.
Dispute scope: `ToolContext` carries the dispute's `customerId` and `transactionId`. Tools refuse any other customer's transaction or customer id, so injected instructions cannot widen what the model can read. Merchant lookups are not scoped (merchants are shared reference data), but the prior-purchase count is always for the dispute's customer.
Untrusted data (rule 7): merchant names, counterparty names and ledger memos inside tool output are wrapped in `<untrusted>`, and any `<untrusted>` tags inside the text are stripped first. Counterparty names are reduced to first name plus last initial. Customer full names and phone numbers are never returned; account references are re-masked to `****1234`.
Details beyond §5: `get_transaction` also returns `merchant_id` (needed for `get_merchant_info`) and an ISO timestamp; `get_ledger_entries` adds a `summary` with `has_debit` and `has_credit_or_reversal`; `find_related_transactions` adds `relation` (`before` or `after`) so the model can pick the later duplicate; `typical_amount_minor` is the median of successful transactions in the last 90 days excluding the disputed one; `get_customer_history` allows `limit` up to 50 (default 20).
Output limit: 4 KB per result; the longest list is trimmed first and `truncated: true` is added; unshrinkable output is replaced by a short note. JSON Schema for the model comes from `z.toJSONSchema(params, { io: 'input' })` so defaulted fields are optional.
Impact: apps/api/src/agent/tools/*, new read functions in db/repos/transactions.ts and disputes.ts.

## D-038 · Audit writer and hash chain (T11)

Date: 2026-10-10 · T11
Decision: `agent/audit.ts` implements §6.4 as written (`sha256hex(prev_hash | seq | kind | tool_name | canonicalJson(input) | canonicalJson(output))`, genesis `0` x 64, WebCrypto). Inputs and outputs over 4 KB are replaced by `{ truncated, original_bytes, preview }` before hashing and storing. `verifyChain` checks, per step and in order: contiguous `seq`, `prev_hash` equals the previous stored hash, and the recomputed hash equals the stored one (from the stored JSON re-canonicalised, so whitespace-only edits do not count as tampering). It reports the first failing `seq`; `checked` counts steps examined including the failing one.
Concurrency: appends for one investigation are serialised in-process, and a unique-violation on `(investigation_id, seq)` triggers a re-read and retry (up to 8 times) for conflicts across isolates.
Limits (consistent with D-004 wording, tamper-evident not tamper-proof): deleting the tail of a chain, or rewriting a whole chain from some seq onward with recomputed hashes, cannot be seen from the chain alone. A later step can anchor it by storing the final hash outside D1 (for example in the case file in R2); not done in the MVP.
Also: `GET /disputes/{id}/verify` (no investigation yet returns `{ valid: true, checked: 0 }`) and the case file's `chain_verification` is now computed for generated files.
Impact: apps/api/src/agent/audit.ts, services/disputeView.ts, routes/disputes.ts, openapi.json.

## D-039 · Prompt and decision schema (T12)

Date: 2026-10-10 · T12
Decision: `agent/decision.ts` holds the Zod `decisionSchema` (§6.3, strict types, no coercion, unknown fields stripped), `submitDecisionTool` (JSON Schema generated from the Zod schema with `io: 'input'`) and `parseDecision`, whose error text names the failing fields and never echoes their values, so it is safe to send back to the model. `agent/prompt.ts` renders the system prompt in the §6.1 order and takes `duplicateWindowMinutes` and `maxSteps` from config. Two lines go beyond §6.1 and are meant to help weaker models: amounts are in kobo, and the outcome that goes with each classification is stated (failed transfer and duplicate: `auto_resolve`; unauthorised, non-delivery and unknown: `escalate`; legitimate: `reject`). The user message always wraps customer notes in `<untrusted>`, strips any tags inside the notes, and uses a placeholder when there are none. The rendered system prompt is covered by a committed snapshot (`agent/__snapshots__`), so wording changes show up in review.
Also recorded the audit chain limitation (D-038) in SPEC §17 and in the README.
Impact: apps/api/src/agent/{decision,prompt}.ts and tests, README.

## D-040 · Agent loop (T13)

Date: 2026-10-10 · T13
Decision: `runAgent` follows §6.2. It creates the investigation row (status `running`, profile and model recorded), writes a `system` start step, then for each model turn writes a `model` step and one `tool` step per tool call, in call order, even though the tools run in parallel. Tool messages carry `{ step_id, ok, data | error }`. An invalid `submit_decision` is answered with a tool error (and a `decision_rejected` system step); one retry is allowed, then a forced final call with only `submit_decision` and `tool_choice` set. A second no-tool-call answer also goes to the forced call. If that does not give a valid decision, `FALLBACK_DECISION` is used (`escalate`, confidence 0, `unknown`, no evidence, safe customer message) and a `fallback_decision` step is written. Model-step input stores only a summary (turn, message count), not the prompt.
The loop updates `steps_count` and token counters as it goes but does not finalise the investigation: evidence validation, policy, status `completed`, `finished_at` and the decision fields are written by the orchestrator (T14 to T16). If the provider throws, the investigation is marked `failed` with a sanitised error and the error is re-thrown, so a queue retry starts a new attempt with a fresh chain.
Found while running against live Workers AI (llama-3.3-70b-instruct-fp8-fast): it rejects assistant messages with `content: null` next to tool calls, so the adapter now sends `""`; its errors arrive as `{"errors":[{"message":...}]}`, which the adapter now reads. In three live runs (duplicate, failed transfer, unauthorised) the classifications were all correct, evidence cited real tool steps and chains verified; confidences were 0.9, 0.9 and 0.5 (fraud flagged). The model made one tool call per turn, used 7 or 8 turns and about 24 to 30 thousand input tokens per case, and the final decision came from the forced call. If cost or latency matters, raise `agent.max_steps` or trim tool output, not the prompt.
Impact: apps/api/src/agent/loop.ts, test/fakeProvider.ts, ai/providers/openai-compatible.ts, prompt.ts (parallel tool call hint) and its snapshot.

## D-041 · Evidence validator and policy engine (T14)

Date: 2026-10-10 · T14
Decision: `validateEvidence` and `applyPolicy` are pure functions in `agent/evidence.ts` and `agent/policy.ts`. Evidence is valid only if at least one item is cited, every claim is non-blank, and every `tool_call_id` is a step of this investigation with kind `tool` whose stored output has `ok: true`; the problem list says which item failed and why. `applyPolicy` evaluates all eleven §7.2 rules in order and returns every triggered reason; the disposition is `auto_resolve` only when none fired. `policyConfigFrom` maps the dotted config keys to camelCase. `unknown` always counts as a review type even if an admin lists it as auto-eligible. Thresholds are inclusive (confidence equal to the threshold passes, amount equal to the cap passes). Rule 3 cannot fire alone for `unauthorised_payment` or `merchant_non_delivery`: they also trip rules 8 and 9 because they have no auto action; that is intended.
Fix found while designing this: `limitForStorage` (T11) replaced oversized outputs with a preview that dropped the tool result's `ok` flag, which would have made a cited step look failed. It now keeps `ok` on truncated objects.
Impact: apps/api/src/agent/{evidence,policy,audit}.ts and tests.

## D-042 · Resolution executor and case file (T15)

Date: 2026-10-10 · T15
Decision: `executeResolution({ db, disputeId, action, actor })` reads the dispute fresh and applies §10 in one atomic write set. `reverse_debit` inserts a `reversal` entry for the full amount on the disputed transaction, copying the account reference from its debit; `refund_duplicate` finds the matching pair (same customer, merchant and amount, successful or already reversed, inside the duplicate window, default 10 minutes) and refunds the later transaction, whichever of the two was disputed; `none` changes no ledger rows. The dispute always gets `status` (`resolved`, or `rejected` for `none`), `resolution_action`, `resolved_by`, `resolved_at`, `updated_at`. If no duplicate pair exists the executor throws `ExecutionError('no_duplicate_pair')` and writes nothing, so callers (queue consumer, analyst endpoints) must treat it as "send to review" or a 409. A dispute that is already `resolved` or `rejected` is returned unchanged (`skipped: 'already_final'`). If the reversal or refund entry already exists the insert is skipped and the dispute is still finalised (`skipped: 'entry_exists'`).
Atomicity: `db/batch.ts` `runAtomically` uses D1 `batch()` in production and a SQLite transaction on better-sqlite3 in tests. Both were checked: tests force a failure on the last statement (a trigger on `disputes`) and see no partial writes, and a throwaway run against the real local D1 showed the same rollback.
Case file: `writeCaseFile(bucket, db, disputeId)` builds the case file (dispute, transaction, customer, latest investigation, steps, analyst actions, chain verification, `generated_at`) and puts it at `cases/{id}/case-file.json`; callers decide what to do if R2 fails, since the ledger change must not be undone by a snapshot failure.
Impact: apps/api/src/agent/{executor,caseFile}.ts, db/batch.ts, db/repos/resolution.ts; the seed insert now reuses `hasBatch`.

## D-043 · Queue pipeline, retries and DLQ (T16)

Date: 2026-10-10 · T16
Decision: `queue/process.ts` `processDispute` implements §9 steps 1 to 5: skip unless the dispute is `queued` or `investigating`; set `investigating`; read config; resolve the active profile; run the agent; validate evidence; apply policy; finalise the investigation row (`completed`, decision fields, disposition, reasons, `finished_at`); set the dispute's classified type; for `auto_resolve` call the executor as actor `agent`; otherwise set `awaiting_review`; write the case file (a failure here is logged and does not fail the job); log one JSON line with ids, status and timing only. The consumer routes by `batch.queue`, validates message bodies (invalid ones are acked and dropped), processes messages concurrently with `Promise.allSettled`, acks on success and calls `retry({ delaySeconds: 5 * attempts })` on error. The DLQ consumer marks the dispute `failed`, makes sure the latest investigation carries an error (it creates a failed investigation row if none exists), and leaves resolved or rejected disputes alone.
Inline mode (`INVESTIGATE_INLINE=true`): the producer runs the same `processDispute` through `ctx.waitUntil` and marks the dispute `failed` if it throws, since inline mode has no retries. If enqueueing fails, `POST /disputes` still returns 201 with the dispute in status `failed` so an analyst can retry it. `POST /disputes` gets its enqueue function from the app (`createApp({ enqueue })` in tests).
New reason code `execution_blocked` (shared enum, web label added): the policy said auto-resolve but the executor could not apply it (for example no duplicate pair found), so the case goes to review with an audit step `execution_blocked`. It is added by the processor, not by `applyPolicy`.
Verified end to end on `wrangler dev` with Workers AI in inline mode: queued, investigating (step count rising), resolved by the agent in about 30 seconds, reversal posted, chain valid, case file served, metrics updated. Queue mode was exercised only through the fake batch tests; `wrangler dev` was not run with `INVESTIGATE_INLINE=false`.
Reminder for T34: `wrangler.jsonc` still defaults `INVESTIGATE_INLINE` to `"true"`; set it to `"false"` for deploys so investigations run through Queues.
Impact: apps/api/src/queue/*, index.ts, app.ts, routes/disputes.ts, packages/shared enums, apps/web labels, openapi.json.

## D-044 · Analyst action endpoints (T17)

Date: 2026-10-10 · T17
Decision: `POST /disputes/{id}/approve|override|escalate|retry` and `PATCH /disputes/{id}/message`, all behind `cases.act`, all returning the full dispute detail. Rules, from §4:

- approve: from `awaiting_review` or `escalated`. A `reject` outcome becomes action `none` (dispute `rejected`); `reverse_debit` or `refund_duplicate` is applied; any other recommendation gives 409 `no_action`; no finished investigation gives 409 `no_recommendation`. An optional `message` replaces the draft customer message in the same step.
- override: body `{ action, reason, message? }`, reason at least 10 characters after trimming. `none` rejects, the other actions resolve.
- escalate: only from `awaiting_review`, body `{ reason }` with the same 10 character minimum (the spec does not give a minimum; chosen so the audit trail carries a real reason).
- message: 20 to 800 characters, only while `awaiting_review` or `escalated`; replaces `customer_message` on the latest investigation (the agent's original text stays in the audit steps).
- retry: only from `failed`, sets `queued` and enqueues. If a retry is already underway (`queued` or `investigating`) it is a no-op.
- Repeating approve, override or escalate on an already `resolved` or `rejected` dispute is a no-op that returns the current state and writes no action row. Every other disallowed transition is 409 `invalid_state` with the current status in `details`. If the fix cannot be applied (no duplicate pair) the answer is 409 `execution_failed` and nothing is written.
  Atomicity: for approve and override the `analyst_actions` row and the optional message change are passed to the executor as extra statements, so ledger entry, transaction status, dispute update and audit row commit together or not at all. Escalate, message and retry use the same atomic helper. The case file in R2 is refreshed after every successful action (best effort).
  `analyst_actions` is written through an insert-only builder (`actionInsert`); the append-only guard test still passes.
  Verified on `wrangler dev` with a live-model case: approve gave 409 `no_action` for a manual-review recommendation, escalate (repeat was a no-op), message edit, override with a short reason gave 400, override resolved with a reversal, a second override was a no-op, the ledger showed one reversal and the audit chain verified.
  Impact: apps/api/src/{routes/actions.ts,services/analystActions.ts,schemas/actions.ts}, agent/executor.ts (extra statements), openapi.json.

## D-045 · Demo submit and eval (T18)

Date: 2026-10-10 · T18
Decision: `POST /demo/submit` (admin, `demo.use`) takes `{ count?, types?, all? }` (default 3 cases, `all` submits everything left), turns unused `demo_cases` into queued disputes (dispute insert and "consumed" mark in one atomic write), skips a case whose transaction already has an open dispute, then enqueues each. It returns `{ created, dispute_ids, remaining }`. There is no reset (D-033); the eval uses up the 40 cases and `pnpm db:reset:local` brings them back.
`GET /demo/eval` returns `{ rows, accuracy, summary }`. `rows` keep the UI mock's fields (`dispute_id`, `expected_type`, `actual_type`, `expected_disposition`, `actual_disposition`, `match`) and add scenario, status, pending flag, per-field matches, evidence validity and duration. A case is evaluated once its latest investigation completed or failed; still running ones are `pending` and left out of the accuracy. A failed investigation counts as a miss. Actual disposition is the investigation's policy disposition, so an `execution_blocked` downgrade counts as `needs_review`. `summary` holds classification accuracy, disposition accuracy, evidence validity, average and p95 duration, a per-scenario table and the models used. Scenarios: failed_transfer, duplicate_charge (including the ambiguous pairs), unauthorised, non_delivery, legitimate.
`pnpm eval [--profile name]` (`src/scripts/eval*.ts`) submits all cases, polls every 5 s (timeout one hour), prints the report and exits 0 when targets are met (classification and disposition at least 90%, evidence validity 100%), 1 when not, 2 when the run itself failed. `--profile` switches the active profile through `PUT /config` and restores it in a `finally`. Reads `API_URL` (default `http://localhost:8787`) and repeated `--header` flags.
Acceptance: a scripted "expected answer" provider runs all 40 cases through the real pipeline and `runEval` reports 100% on classification, disposition and evidence; wrong answers and invented evidence are reported as misses. Verified on `wrangler dev` with the live model for two cases (both correct, valid evidence, average 46 seconds with two running together) and the CLI error paths; the full 40-case live run was not done because of its cost and time.
Inline mode now runs at most three investigations at once (`queue/limiter.ts`) so `all: true` does not fire 40 simultaneous model calls. For deployed queue mode, set `max_concurrency` on the consumer in `wrangler.jsonc` (T34) for the same reason; also note an inline investigation shares its request's subrequest budget, so inline mode is meant for local use.
Impact: apps/api/src/{routes/demo.ts,services/demo.ts,services/evaluation.ts,scripts/eval*.ts,queue/limiter.ts}, README.

## D-046 · Orval client, fetcher and query client (T20)

Date: 2026-10-10 · T20
Decision: `orval` (in the approved stack) is a dev dependency of `apps/web`; `pnpm --filter web api:generate` reads `../api/openapi.json` and writes `app/api/generated` (tags-split, one folder per API tag, models in `generated/model`, `clean: true`). Generated files are committed (they are excluded from Prettier and ESLint) so a fresh clone typechecks without running the generator; never edit them by hand.
Config choices found by trying them: `override.fetch.includeHttpResponseReturnType: false` makes every generated function and hook return the parsed body instead of `{ data, status, headers }`, which matches the shape the UI mocks already return, so wiring a screen is a swap of the hook. Setting `query.useMutation: true` explicitly makes Orval also generate GETs as mutations, so the defaults are used (GET becomes a query, everything else a mutation).
`app/api/fetcher.ts` exports `apiFetch(url, init)` (the mutator), `ErrorType` and `BodyType`. Paths in the OpenAPI document already start with `/api/v1` (D-032), so the fetcher adds no base URL. It sends `credentials: 'include'`, sets JSON headers, parses JSON (empty bodies give `undefined`) and throws `ApiError` with `status`, `code`, `message`, `details` and `requestId` (from the error body, falling back to the `x-request-id` header; odd or non-JSON error bodies get code `http_error`). Network failures become `ApiError` with status 0 and code `network_error` and a friendly message; aborts are rethrown untouched so React Query can cancel cleanly.
`ApiError` now lives in `app/api/errors.ts`; the mock layer re-exports it from `~/mocks/types` so existing mock code keeps working with the same constructor arguments.
Query client defaults: `staleTime` 5 s, one retry for server errors and none for 4xx, no refetch on window focus, and no polling in background tabs (`refetchIntervalInBackground: false`), which covers the "pause when hidden" rule. Per-screen polling intervals (3 s list, 1.5 s detail and trace) are set by the screens in T24 to T26.
`apps/web/vitest.config.ts` adds the `~` alias and a node environment (the Vite config loads the React Router plugin, which cannot run under Vitest).
Verified: `/me`, `/health`, a validation error and a 404 all work through the Vite dev proxy to `wrangler dev`.
Impact: apps/web/{orval.config.ts,vitest.config.ts,app/api/*,app/lib/query-client.ts,app/mocks/types.ts}.

## D-047 · Profile `extra_body` and reasoning models on Ollama (T33 groundwork)

Date: 2026-10-10 · detour between T20 and T21
Decision: an `AI_PROFILES` entry may carry `extra_body`, an object merged into every chat request for that profile. The keys `model`, `messages`, `tools`, `tool_choice`, `max_tokens`, `temperature` and `stream` are ignored there, so a profile cannot change what the agent sends. It is never returned by `GET /config/ai-profiles`. Reason: reasoning models need a switch to turn thinking off and each server spells it differently.
Measured on Ollama 0.34.4 with `qwen3.6:latest` (35.5B mixture of experts; capabilities tools and thinking) on the user's machine, same one-line question: default 32 s and 272 tokens; `reasoning_effort: "none"` 0.3 s and 4 tokens; `think: false` on `/v1/chat/completions` had no effect (still thinking). So the working setting for Ollama's OpenAI-compatible endpoint is `"extra_body": {"reasoning_effort": "none"}`.
Two real investigations on that profile (duplicate charge, unauthorised payment): both classified correctly, evidence valid, chains valid, 22 and 28 seconds, 2 and 3 model turns (the model batches tool calls), 5.5K and 9.9K input tokens. The Workers AI llama model needed 7 to 8 turns and 24K to 30K input tokens for similar cases, so the speed follow-up in D-040 applies to that model, not to Qwen. The profile test endpoint takes 0.7 s on this setup.
Impact: ai/profiles.ts, ai/providers/openai-compatible.ts, `.dev.vars.example`, README.

## D-048 · Short step references and per-profile timeout (from the first on-prem eval)

Date: 2026-10-10 · follow-up to T18
Evidence from the first `pnpm eval --profile onprem` run (qwen3.6, three cases at a time): classification and disposition 95%, evidence validity 92.1%. Two cases failed on the adapter's 60 s timeout, and three finished cases cited step IDs that do not exist because the model mistyped or invented the 26 character ULIDs.
Decision 1: tool results now carry `step_id` as a short reference, `S<n>`, where n counts tool results only (`S1` is the first tool result, `S2` the second; model and system steps are not numbered, so a short reference can never land on one), and the prompt tells the model to copy it exactly. `validateEvidence` resolves `S<n>` (case and surrounding spaces ignored) or an exact full step ID to the real step and checks it the same way as before (must be a `tool` step with `ok: true`). Anything else, including near misses such as a changed case or a typo, is rejected; nothing is guessed. The validator returns the evidence with references replaced by the real step IDs and the processor stores that version, so the stored decision, the UI and the case file always point at real steps. Integrity is unchanged: a reference only resolves to a step that exists in this investigation's hash chain.
Decision 2: a profile may set `timeout_ms` (1000 to 900000, default 60000), used for every model call of that profile; the profile test endpoint uses the smaller of that and 15 s. The user's local profile uses 180000.
Impact: agent/{evidence,loop,prompt,decision}.ts, queue/process.ts, ai/profiles.ts, routes/config.ts, README, `.dev.vars.example`.

Result of the re-run after both fixes (qwen3.6 on Ollama, reasoning off, 40 fresh demo cases, 3 at a time): all 40 finished, no timeouts; classification 100%, disposition 97.5%, evidence validity 97.5%, average 104.7 s and p95 162.7 s per case under 3-way concurrency (first run: 95%, 95%, 92.1%, two failures). The two remaining misses came from two different cases: one cited `S1` when `S1` was still the system start step (fixed by numbering tool results only), and one failed transfer was classified correctly but cited a single piece of evidence, so the policy (two required) sent it to review (prompt now asks for at least two tool results when recommending an automatic fix). Both of those changes were made after the run and are not yet measured by an eval.

## D-049 · Dashboard wired to the real API

Date: 2026-10-10 · between T20 and T21
Decision: the data screens now use the generated Orval client through `app/api/hooks.ts` (same hook names the screens already used, so the screens changed only in their imports): overview and metrics, cases list and search, case detail with live polling (list 3 s while anything is queued or investigating, detail 1.5 s while active, trace 1.5 s until done, appending steps with `after_seq`), analyst actions with the existing optimistic status updates, chain verification and case-file download, settings (profiles, switching the active profile, profile test, policy config), the audit log's investigations and actions tabs, and the demo drawer. UI types now come from the generated models via `app/api/types.ts` (`InvestigationSummary` is derived from `DisputeDetail`; `DisputeQuery` is derived from the generated list params), which removes the hand-copied type file. The settings screen keeps its four short fields; `app/api/config-map.ts` maps them to the dotted config keys.
Still simulated in the browser (`app/mocks/`, now only session, staff, team and access events): sign-in, the Team page, and the access-changes tab. They need the staff table, `/team`, `/audit/access` and Cloudflare Access sign-in from §18 and T32. The mock disputes store and scenario builder were deleted.
API changes made for the dashboard: `sort` now also accepts `priority` (awaiting review, escalated, failed, investigating, queued, resolved, rejected, then earliest SLA) and `updated_at`; new `GET /audit/investigations` and `GET /audit/actions` (paged, `audit.view`); trace summaries for model turns say which tools were requested or what the model said. Contract fix found by the typed client: registering a schema and then using `.nullable()` on it made the registered component itself nullable in OpenAPI (`ChainVerification`, `InvestigationSummary`); the nullable uses now wrap an unregistered base shape.
UI notes: the trace "details" rows are now derived in the browser from the tool result (`lib/step-details.ts`: scalars and one level of nesting, money and times formatted, raw IDs and ISO duplicates hidden, untrusted tags removed). The decision card shows the provider kind only when known. Table error states (cases, audit tabs, team) use the centered layout with extra vertical padding to match the empty states.
Verified: every generated call the screens use was exercised through the Vite proxy against the live API with the 40 evaluation disputes (filters, priority sort, search, detail, incremental trace, chain verification, case file, metrics, config, profiles, both audit lists, eval, and the typed 404 and 400 errors). Not verified: the screens were not opened in a browser in this session, so layout, polling behaviour and the new error-state spacing still need a visual check.

## D-050 · Staff accounts, team management and Cloudflare Access sign-in (T32, SPEC §18)

Date: 2026-10-10 · T32 and the simulated pages
Decision: the last simulated pieces of the dashboard are real. New tables `staff` (unique email and staff ID) and `access_events` (append-only; the guard test now covers it and the repo exports only insert and read). Endpoints: `GET/POST /team` and `PATCH /team/{id}` (role, or suspend or reinstate), all behind `team.manage`; `GET /audit/access` (paged, `audit.view`); `GET /me` now returns `{ email, name, staff_id, role, auth_mode, signed_in_at }`.
Authentication: `AUTH_MODE=access` verifies the `Cf-Access-Jwt-Assertion` token with WebCrypto, no library: RS256 only (so `alg: none` and HS256 are refused), signature against the team's JWKS, audience, issuer `https://{team domain}`, `exp` and `nbf` with 30 s leeway, and an email claim. Keys are cached for an hour in the isolate, refreshed once when an unknown key id shows up (at most once a minute), and the last good keys are reused if the key endpoint fails; with no keys it fails closed. Failures return a generic 401 and log only the reason, never the token. Service tokens are not accepted for the dashboard API because they carry no email.
Authorisation: after identity, the person is looked up in `staff` on every request, so suspending takes effect on the next request and role changes apply immediately. No row means 403 `no_access`; suspended means 403 `suspended`; an invited person is activated on first request and a `first_sign_in` event is written; `last_sign_in_at` refreshes at most hourly. First admin: in Access mode only, while the team is empty, an email listed in `ADMIN_EMAILS` is created as an active admin (and logged); once anyone exists `ADMIN_EMAILS` no longer grants anything.
Local development: `AUTH_MODE=dev` has no tokens. A request without a header runs as `dev@local` (a virtual admin if no staff row exists, otherwise that row). The dashboard signs in by staff ID and sends it as `x-dev-user`; the API honours that header only in dev mode (a test checks it is ignored in Access mode) and accepts a staff ID or an email. The dashboard stores the dev identity in localStorage and the code is compiled out of production builds.
Team rules are the shared `checkRoleChange` (no self-change, never the last active admin) plus: inviting normalises the email, rejects a duplicate email or staff ID with 409 `duplicate` and `details.field`, and writes an `invited` event; changing to the current role or suspending someone already suspended is a no-op with no event; reinstating restores `active` if the person had signed in, otherwise `invited`. Through the API the last-admin rule cannot trigger (the acting admin is always a second active admin), so it is tested on the service as a safety net against races.
The seed now includes a demo team (a real `dev@local` admin 100001, admins 100482 and 100517, analyst 100731, viewer 100905, suspended 100288, invited 100346) and three access events, also in the SQL export.
Dashboard: the `app/mocks` folder is gone. Sign-in: in development a staff ID form checked against the real API (the token and single-sign-on steps of the simulation are removed); in production a landing page that continues to the app, which then checks `/me`; both show a notice when someone was sent back (`ended`, `suspended`, `no_access`). The shell's route loader calls `/me` through a shared query client and redirects on 401 or 403; `/me` is re-checked every minute so a suspension is noticed while the app is open. Sign-out clears the dev identity locally and goes to `/cdn-cgi/access/logout` in production. Team and Audit's access tab use the generated hooks.
Tests: 17 new JWT tests with generated key pairs (valid, wrong audience, expired, not yet valid, bad signature, forged key id, tampered payload, wrong issuer, alg none and HS256, malformed, no email, key caching, rotation, refetch limits, key endpoint failure), 18 for the sign-in flows, about 30 for team and access log rules.
Verified end to end on `wrangler dev` plus the Vite proxy: every seeded identity, the suspended and unknown cases, first sign-in activation, invite, duplicate, bad staff ID, promote, suspend then immediate block, reinstate, self-demotion refused, the access log. Not verified: the screens were not opened in a browser, and the Access path was tested with generated keys but not against a real Cloudflare Access application.
Impact: apps/api/src/{auth,middleware/auth.ts,routes/{team,me,audit}.ts,services/team.ts,schemas/team.ts,db/repos/{staff,accessEvents}.ts,seed/team.ts}, migration 0001, README, apps/web/app/{lib/session.ts,api/hooks.ts,routes/{login,shell,team,audit}.tsx}.

## D-051 · Tolerant decision parsing and a clearer forced final call (found testing Workers AI)

Date: 2026-10-10 · quick check of the hosted profile after the staff and auth work
Finding: Workers AI (llama-3.3-70b) sometimes sends fields in the wrong JSON type: `evidence` as a JSON-encoded string and `fraud_suspected` as `"false"`. The strict schema rejected that decision. It happened on the last allowed turn, so the only chance left was the forced final call, which answered with confidence 0 (it read "run out of turns" as a reason to report no confidence) and sent a correct duplicate-charge case to review for `low_confidence`.
Decision 1: `normalizeDecisionArgs` runs before the strict Zod check and reads only unambiguous text encodings: an `evidence` string that parses to a JSON array, `"true"` or `"false"` (any case, trimmed) for `fraud_suspected`, and plain decimal text for `confidence`. Everything else (words like `high` or `maybe`, `0.9x`, an evidence string that parses to an object, numbers where a boolean belongs) is still rejected, and all range, length and enum checks still apply to the result. This replaces the earlier test that insisted on rejecting any string-typed value.
Decision 2: the forced final-call message now says to base confidence on the strength of the evidence already gathered, not on the turns running out, and to send evidence as an array and `fraud_suspected` as a boolean.
Live check on Workers AI after the change (3 cases): failed transfer and one duplicate charge resolved automatically (confidence 0.9 and 0.95, valid evidence, no rejected decisions); a second duplicate was classified `legitimate_transaction` with confidence 0.9 and went to review, which is a model judgment error and not a parsing problem. Over all six hosted runs today classification was 5 of 6 and evidence validity 6 of 6.
Impact: apps/api/src/agent/{decision,loop}.ts and tests.

## D-052 · Deploying from GitHub Actions (T34)

Date: 2026-10-10 · T34
Decision: `.github/workflows/ci.yml` has two jobs. `check` (every push and pull request): install with a frozen lockfile, `format:check`, typecheck, lint, test. `deploy` (pushes to `main` and manual runs, after `check`, in the `production` environment, one at a time, never cancelled midway): skips itself with a notice if `CLOUDFLARE_API_TOKEN` or `CLOUDFLARE_ACCOUNT_ID` is missing, otherwise runs `pnpm run deploy`: build the web app with offline icons (`build:prod`), `deploy:prepare`, then `deploy:release` (remote D1 migrations, `wrangler deploy`, bulk upload of Worker secrets, secrets file removed afterwards). Node 24; pnpm is installed explicitly (`npm install --global pnpm@11.25.0`) after Node because `pnpm/action-setup` can object to a version in both its input and `devEngines`, which could not be tested here. Third-party actions are limited to checkout and setup-node at v4.
Provisioning without a login: `deploy:prepare` calls the Cloudflare REST API with the token, looks up the D1 database, KV namespace, R2 bucket and queues by name (names come from `wrangler.jsonc`, the KV title is `<worker>-cache`) and creates only what is missing. It is idempotent by construction and tested against a stateful fake of the API (second and third runs create nothing; similar names such as `resolve-db-old` are not mistaken for the real ones; paginated KV listing). I chose this over Wrangler's own automatic provisioning because the docs do not say what a repeat deploy does when the IDs cannot be written back to the repo, and a duplicate database would split production data. `D1_DATABASE_ID` and `KV_NAMESPACE_ID` variables skip the lookups. List endpoints were checked in the Cloudflare API docs; the create calls use the same collection paths (`POST /d1/database`, `/storage/kv/namespaces`, `/r2/buckets`, `/queues`) and have not been run against a real account.
The committed `wrangler.jsonc` stays generic and local-safe (placeholder IDs, `AUTH_MODE` access). The deploy renders `wrangler.deploy.json` (gitignored, written next to it so relative paths hold) with real IDs and production values: `AUTH_MODE=access`, `INVESTIGATE_INLINE=false`, the Access domain and audience, `ADMIN_EMAILS`, a single `hosted` Workers AI profile (no `localhost` profile in production), and `max_concurrency: 3` on the investigation queue consumer to protect the model from bursts. Missing Access values do not fail the deploy: it ships locked (every request refused) and prints a warning, because the Access audience tag cannot exist before the Worker's address does. Secrets (`AI_KEY_HOSTED`, optional `AI_GATEWAY_AUTH_TOKEN`) go to a mode-600 temporary file and are never written to the config.
Verified locally: `wrangler deploy --dry-run` accepts the rendered config (all bindings resolve, 70 assets read, no warnings); the production build has no reference to the public Iconify API and no dev-only routes; `wrangler dev` with the built assets serves the app at `/`, static files, SPA deep links, and `/api/*` from the Worker. Not verified: an actual deploy, the Access path against a real Access application, and the workflow running on GitHub.
Production data: the pipeline never seeds. `db:seed:sql` now leaves out the demo team by default (`--with-team` adds it) because a non-empty team disables the first-admin bootstrap and would put fake admins into production. `pnpm deploy` is a built-in pnpm command, so the documented command is `pnpm run deploy`.
Impact: .github/workflows/ci.yml, apps/api/src/{deploy,scripts/prepare-deploy.ts,test/fakeCloudflare.ts}, package scripts, .gitignore, README (deploy section rewritten).

## D-053 · R2 is optional at deploy time (first CI run)

Date: 2026-10-11 · T34
Finding: the first real deploy run stopped with `GET /r2/buckets failed with 403: Please enable R2 through the Cloudflare Dashboard (code 10042)`. R2 must be switched on once per account (and can ask for a payment method), which is an account setting and not a token problem. The error hint also wrongly told the user to check token permissions.
Decision: `CloudflareApiError` now carries Cloudflare's error code, and code 10042 produces its own hint. The provisioning step treats "R2 not enabled" as a normal outcome: everything else (D1, KV, queues) is still set up, the rendered config leaves out the `r2_buckets` binding, and the deploy prints a warning with the fix. Other R2 failures (wrong token, server errors) still stop the deploy. The app already supports a missing bucket: the case-file endpoint builds the file on request when no snapshot exists, analyst actions and finished investigations skip the snapshot (`writeCaseFile` returns false), and none of that fails a request. Once R2 is enabled, the next deploy creates the bucket and adds the binding on its own. Verified with a Wrangler dry run of the no-R2 config and with tests that run the case-file endpoint, an analyst action and a full investigation with no bucket at all.
Also found by the new tests before it reached production: an edit that stopped the error code from being passed along had silently not applied, which would have made the fallback never trigger.
Impact: apps/api/src/deploy/*, scripts/prepare-deploy.ts, agent/caseFile.ts, routes/disputes.ts, services/analystActions.ts, README.

## Theme taken from the sibling design system

- Palette, radii, type and focus/button/brand tokens now follow the sibling design system: navy-ink text on blue-slate neutrals in light, graphite in dark, cobalt accent (own button token), ink brand colour, cobalt focus, radii 6/10/14/20, headings at 600.
- Primary colour is cobalt (`#2450d6` light, `#7b9bff` dark), chosen over teal, mulberry and ink from a side-by-side preview; the sibling system's orange and navy are not used. Info moved to teal to stay clear of the blue. Added `--danger-contrast` for text on destructive buttons.
- New dependencies: `@fontsource-variable/figtree` (UI face) and `@fontsource-variable/nunito` (wordmark), replacing Geist for sans. Geist Mono stays for IDs and code.
- Cards lose the rest shadow, section card headers lose their rule, gradient strip removed from the decision card, KPI sparkline and progress bar removed, greeting dropped from Overview, CBN window note moved into the header line.
- Outcomes chart uses accent for auto-resolved, warning and danger for their meanings, and neutral steps for the rest.
- `docs/UI-DESIGN.md` §2.1 to §2.3 still list the old violet values.

## D-054 · Migrate the web UI to Material 3 Expressive (M3-0)

Date: 2026-11-06 · Phase 0 of the Material migration
Decision: the web app moves from the sibling-system theme to Material 3 Expressive. Radix primitives and Tailwind v4 stay; components are restyled to the M3 spec rather than replaced by a component library. Spacious density first; compact density is a later phase. Light and dark schemes from day one, high-contrast schemes after the base is stable.
Why not a library: `@material/web` says in its README that it is in maintenance mode pending new maintainers and has no Expressive components. MUI follows an older Material spec and would replace Radix and the whole `components/ui` layer.
Source of values: token numbers were read from the `@material/web` 2.5.0 package (Apache-2.0): `tokens/versions/latest/sass` and `labs/gb/styles` (including an official `tailwind.scss` mapping of `--md-sys-*` onto Tailwind v4 `@theme`). Values are copied into our own `tokens.css`; the package is not a dependency. The m3.material.io pages render client-side and could not be fetched, so spec prose (component anatomy, Expressive behaviors) is not verified from the site; every component is checked against the token files above and, where they are silent, recorded here.
Impact: apps/web/app/styles, components, routes; docs/M3-MIGRATION.md holds the mapping and phases.

## D-055 · Dynamic color with material-color-utilities (M3-0)

Date: 2026-11-06
Decision: add `@material/material-color-utilities` 0.4.0 (Apache-2.0, no runtime dependencies, published 2026-01-21) so the palette is generated at runtime from a seed color. It exports `DynamicScheme`, `Variant`, `SchemeTonalSpot`, `SchemeExpressive`, `SchemeVibrant`, `SchemeFidelity`, contrast levels from -1 to 1 and a spec version option.
Seed: default stays the current cobalt `#2450d6`. Open for review: whether the seed is chosen per browser (Settings, Appearance) or also set per organisation through config.
Variant: default is Tonal Spot so the primary stays recognisably the brand blue. The library's `SchemeExpressive` variant is a different thing from the Expressive design language: it detaches the primary hue from the seed. Shape, motion and type are Expressive regardless of the variant.
No flash on load: the computed variables are cached in `localStorage` and applied by the inline theme script before first paint, as the theme class is today.
Semantic status colors (success, warning, info) are M3 custom colors, generated by the same library and harmonized toward the primary, each with color, on-color, container and on-container roles.
Impact: apps/web/package.json, app/lib/theme.tsx, app/styles/tokens.css.

## D-056 · Roboto Flex and Roboto Mono (M3-0)

Date: 2026-11-06
Decision: `@fontsource-variable/roboto-flex` 5.3.0 (import the `full.css` build, which keeps the wght, wdth, opsz and GRAD axes the Expressive type scale uses) and `@fontsource-variable/roboto-mono` 5.3.0 replace Figtree, Nunito, Geist and Geist Mono. The wordmark moves from Nunito to Roboto Flex with width and weight axes. Old font packages are removed in the cleanup phase, not before, so each phase builds.
Impact: apps/web/package.json, tokens.css, brand-mark.

## D-057 · Material Symbols replace Hugeicons (M3-0)

Date: 2026-11-06
Decision: icons come from `@iconify-json/material-symbols` (1.2.97), Rounded style, with the filled variant for selected states. The `AppIcon` wrapper, the semantic keys in `app/lib/icons.ts` and the offline bundle script stay; only the names and the Iconify prefix change. `icons:check` and `icons:build` are updated for the new prefix. Production still makes no runtime call to the public Iconify API. Rule 15 in CLAUDE.md names Hugeicons and needs the same one-word edit when this lands (Phase 2).
Impact: app/lib/icons.ts, app-icon.tsx, scripts/icons-*.mjs, package.json.

## D-058 · Spring motion without a new dependency (M3-0)

Date: 2026-11-06
Decision: the Expressive spring tokens are kept as data (spatial: fast 1400/0.9, default 700/0.9, slow 300/0.9; effects: fast 3800/1, default 1600/1, slow 800/1; stiffness/damping). CSS has no springs, so for CSS transitions we precompute each token into a `linear()` easing curve and a duration at build time, exposed as `--md-sys-motion-spring-*`. Shape morph on press and layout movement use the `motion` package already in the app with the same stiffness and damping. Duration and cubic-bezier easing tokens from the spec stay for simple fades. `prefers-reduced-motion` switches springs to effects-only fades.
Impact: tokens.css, a small token script, components with press, selection and enter animations.

## D-059 · Spacious density is the baseline (M3-0)

Date: 2026-11-06
Decision: components are built at M3's default (spacious) sizes. Sizes read from a density token so compact can be added later without editing components. Two existing workarounds conflict with this and are removed in Phase 4: the `--app-zoom: 0.9` scale under 1200px and the hard hide of the app under 1024px (`screen-too-small`). They are replaced by M3 window size classes (compact, medium, expanded) with a navigation bar, rail and drawer.
Impact: tokens.css, shell, screen-too-small.

## D-060 · Phase 1 token layer (M3-1)

Date: 2026-11-06 · Phase 1 of the Material migration
Built: `app/lib/m3/` (options, scheme, spring, runtime, use-dynamic-color), `app/styles/m3.css` (shape, state, focus, elevation, motion), `app/styles/m3.generated.css` (colors for light, dark and `prefers-contrast: more`, plus spring tokens; written by `pnpm --filter web tokens:generate`, ignored by Prettier, checked by a test that fails when it is stale).
Spec version `2025`, variant Tonal Spot, seed `#2450d6`. For this seed the variants give primary `#515d8c` (Tonal Spot), `#044ae5` (Vibrant), `#0037b4` (Fidelity), `#455aaa` (Expressive variant, hue detached from the seed). Changing the default is one constant in `options.ts`.
Status colors: `success`, `warning`, `info` are built from a tonal palette of the source color harmonized toward the seed, on fixed tones (light 40/100/90/10, dark 80/20/30/90, with medium and high contrast sets). The first attempt used the Fidelity scheme and produced dark containers, because Fidelity puts the source color in the container role; tests caught it.
Tests: every text pair (on-X on X, on-surface on all five containers, on-surface-variant, status on surface and on container) is at least 4.5:1 for 6 seeds, 6 variants and both modes; at least 7:1 at high contrast on the default seed; outline at least 3:1 on surface.
Legacy names: `--bg`, `--surface`, `--accent`, `--danger` and the rest are now aliases of M3 roles in `tokens.css`, so every screen already uses the generated palette. One rename was unavoidable because Tailwind's `surface` now means the M3 page surface: 83 uses of the old card `surface` became `surface-container-low` and 18 uses of `bg` became `surface`. `--color-secondary` and `--color-primary` now mean the M3 roles (no usage of the old secondary existed).
Not changed yet: radii (Tailwind `rounded-*` still 6/10/14/20, M3 shape tokens exist beside them), fonts, icons, density, `--app-zoom`. Those are Phases 2 to 4.
Runtime dynamic color: `applyDynamicTheme` loads the generator on demand, writes a `<style id="m3-dynamic-theme">` with boosted specificity (`html:root`, `html.dark`) and caches it in `localStorage` (`resolve-m3-theme`); the inline init script re-inserts it before first paint. The library is not in any client chunk until a seed picker calls it (checked in the production build). There is no picker yet; it belongs to Settings in Phase 7.
New dev dependency: `tsx` in `apps/web` (already used by the api package) because `@material/material-color-utilities` has an extensionless internal import that plain Node cannot load. Vitest inlines that package for the same reason.
Not verified: no screenshots (no browser available in this session). The compiled CSS was inspected and the dev server returns 200 for `/` and `/design`; contrast was checked by test, not by eye. Status color tone sets were checked at standard and high contrast only.
Impact: apps/web/{app/lib/m3,app/styles,scripts,vitest.config.ts,package.json}, .prettierignore, README, 51 component and route files for the class rename.

## D-061 · Phase 2: type, icons and shape (M3-2)

Date: 2026-11-06
Fonts: `@fontsource-variable/roboto-flex` (the `opsz.css` build: weight and optical size, about 84 KB for Latin) and `@fontsource-variable/roboto-mono`. Roboto Flex has no `ROND` axis, so the emphasized styles use only the weights from the spec (500 or 700) and the browser's automatic optical sizing; the wordmark is Roboto Flex at weight 800. Removed: Figtree, Nunito, Geist, Geist Mono. `html` is now 100% (it was 95%), so rem sizes match the spec's px values.
Type scale: `app/lib/m3/typescale.ts` is the single source (15 styles, regular and emphasized, sizes, line heights, tracking and weights from the `@material/web` token files). It generates `m3-type.generated.css` (a Tailwind `@theme` plus an `@source inline` safelist so gallery classes built from strings still compile) and feeds the `tailwind-merge` config in `cn()`. Without that config `text-body-md` was read as a text color and silently dropped next to `text-text-2`; the same bug existed for the old `text-small` and `text-h2`. Tests cover it.
Class mapping applied to 238 uses: display to emphasized-headline-lg, kpi to emphasized-display-sm, meter to emphasized-headline-md, h1 to emphasized-headline-sm, h2 to emphasized-title-lg, h3 to emphasized-title-md, body and small to body-md, caption to label-md, code to body-sm. Body and small are now the same size (14px); the old 13px had no M3 equivalent. Headings use the emphasized set to keep roughly the weight they had.
Icons: `@iconify-json/material-symbols` 1.2.97, Rounded. In this Iconify set the plain `-rounded` glyph is the filled one and `-outline-rounded` is outlined, so every key resolves to the outlined name (the M3 default) and the five `nav.*` keys also have a filled name in `ICONS_FILLED`, used when the item is selected (`AppIcon filled`). 47 keys, 53 bundled icons. `icons:check` passes against the live Iconify API, the local set and the offline bundle; `build:prod` still has no runtime Iconify calls. Smartphone has no `-rounded` icon; `phone-android` is used. Removed `@iconify-json/hugeicons`. CLAUDE.md rule 15 and the stack line now say Material Symbols.
Shape: Tailwind radii follow Google's mapping: xs 4, sm 8, md 12, lg 16, xl 20, 2xl 28, 3xl 32, 4xl 48, all pointing at `--md-sys-shape-corner-*`. Existing `rounded-*` classes grew by 2 to 4 px.
Not verified: no screenshots. Glyph choices for the trace and type icons are my picks from the Material Symbols names and have not been looked at; `/_dev/icons` shows them all.
Impact: apps/web/{app/styles,app/lib/{icons.ts,cn.ts,m3/typescale.ts},app/components,app/routes,app/design,app/brand,scripts,package.json}, README, CLAUDE.md.

## D-062 · Phase 3A: actions (M3-3a)

Date: 2026-11-06
Source: sizes, shapes and colors read from `@material/web` 2.5.0 component tokens (`button-{xsmall..xlarge}`, `icon-button-*`, `fab*`, `extended-fab-*`, `filter-chip`, `assist-chip`, `outlined-segmented-button`, `button-filled|tonal|outlined|text|elevated`).
Button: variants `filled`, `tonal`, `elevated`, `outlined`, `text` and `destructive` (filled with the error roles; M3 has none, so this one is ours). Sizes `xs` 32, `sm` 40 (default), `md` 56, `lg` 96, `xl` 136 px, with the spec's padding, gap and label style per size. Shapes `round` (default) and `square`. Pressing morphs the corners to the spec's pressed shape using the fast spatial spring (a `linear()` transition on `border-radius`); the round radius is half the height rather than `9999px`, so the morph is visible. Toggle buttons (`selected` prop, `aria-pressed`) swap round and square. State layers (8, 12, 12 percent) come from a shared `m3-state-layer` utility on a `::before`; disabled is 12 percent container and 38 percent content; the focus ring is 3 px, 2 px outside, in `secondary` as the spec says (`--focus` changed from primary).
No ripple: Expressive replaces it with the shape morph and state layer.
Defaults kept for migration: the default variant stays `outlined` (the old `secondary`), although M3's own default is filled, so the 71 buttons that name no variant keep their meaning. `size="icon"` and `size="icon-sm"` still exist on `Button` (40 and 32 px squares) so the 12 existing icon buttons did not need rewriting; new code should use `IconButton`, which adds the standard, filled, tonal and outlined styles, narrow and wide widths, and a filled glyph when selected.
Migration: 75 `<Button>` tags rewritten by a brace-aware script (`primary` to `filled`, `secondary` to `outlined`, `ghost` to `text`, `size="sm"` to `xs` so the compact buttons stay compact); `buttonStyles` call sites updated; the decision card's action variants renamed. Default buttons are now 40 px instead of 36 px, in line with the spacious decision.
New: `IconButton`, `Fab` (small, medium, large, extended; five tones, elevation 3), `Chip` (assist, filter with check, input with remove, suggestion; 32 px, small radius). Segmented control rebuilt as the outlined segmented button (40 px, outline, secondary container when selected, a check replaces the icon); it lost the sliding thumb.
Icon sizes now include 28, 32, 36 and 40 (large icon buttons and FABs).
Gallery: `/design` has an Actions section with every variant, size, shape, toggle, state, icon button, FAB and chip.
Not verified: no screenshots; the shape morph and chip padding were checked in the compiled CSS, not on screen. Large and extra large buttons exist but nothing uses them yet.
Impact: components/ui/{button,icon-button,fab,chip,segmented-control}.tsx, styles/tokens.css, design/actions.tsx, routes/design.tsx and about 30 files that use Button.

## D-063 · Phase 3B: inputs (M3-3b)

Date: 2026-11-06
Text fields: outlined, 56 px, 4 px radius, 1 px `outline` border (hover `on-surface`, focus `primary` plus a 2 px ring, error `error`), body-large text. The label floats onto the border when the field is focused or has a value; it is a `<label>` that follows the input and reacts to `:placeholder-shown`, so `Input` and `Textarea` always carry a placeholder (a single space unless one is given). A real placeholder stays hidden until focus, but only inside `Field`; a bare `Input` (the cases search) keeps a normal visible placeholder and is 40 px tall. The label's background matches the field's fill (`surface-container-low`) to notch the outline, so a field on a surface of another color shows its own fill. Supporting and error text sit below in body-small. `Field`'s call signature did not change, so none of its 17 call sites were edited.
Select: native `<select>` restyled as an outlined field (40 px, or 32 px small) with a trailing arrow; it has no floating label. The M3 menu-style select needs a Radix Select and is left for Phase 3C with menus.
Checkbox: native input hidden over a 40 px state layer, 18 px box with 2 px border, check icon, primary when selected, error when `aria-invalid`. Indeterminate is not built; nothing uses it.
Radio: 20 px ring with 10 px dot inside a 40 px state layer. Switch: 52 by 32 px track, 2 px outline; the handle is 16 px unselected, 24 px selected and 28 px while pressed, moved with the fast spatial spring (the `m3-spatial` utility). No icon in the handle. Slider: 16 px track (`primary` over `secondary-container`), 4 by 44 px handle that narrows to 2 px on press, with a 6 px gap cut around it by an outline in the surface color; this assumes the slider sits on `surface-container-low`. OTP boxes follow the outlined field style at 56 px.
Cases filter rows grew to 40 px to hold the checkbox target. Gallery: a new Inputs section replaces the old input and segmented specimens (segmented lives in Actions).
Not verified: no screenshots; floating-label behavior, the notch and the switch handle motion were checked in compiled CSS only.
Impact: components/ui/{field,checkbox,form-controls,select,otp-input}.tsx, styles/tokens.css, routes/cases.tsx, design/{inputs,controls}.tsx, routes/design.tsx.

## D-064 · Phase 3C: containers and overlays (M3-3c)

Date: 2026-11-06
Values from `@material/web` 2.5.0 tokens (`dialog`, `sheet-side`, `plain-tooltip`, `snackbar`, cards, `primary-navigation-tab`, `banner`).
Dialog: `surface-container-high`, 28 px radius (`rounded-2xl`), elevation 3, headline-small title, no border; the footer lost its top rule and tinted background and holds the actions at the end, as in the spec. The scrim lost its blur (the spec scrim is a flat 32% color). Dialog tones use the M3 container roles (info, warning from the custom status colors, danger from `error-container`). The side sheet is `surface-container-low`, 16 px start corners, elevation 1, title-large. The command palette and settings save bar use the same dialog and snackbar treatments.
Popover is a menu surface (`surface-container`, 12 px radius, elevation 2). The spec token says 4 px for menus; that looked inconsistent next to 12 px cards, so 12 px is my choice. The real menu pattern (list items with state layers) has no component yet; nothing in the app needs it beyond the user menu.
Tooltip: plain tooltip, `inverse-surface`, body-small, 4 px radius, no arrow (the spec has none). Snackbar (sonner): `inverse-surface`, 4 px radius, elevation 3, action in `inverse-primary`.
Tabs: primary tabs, 48 px tall, title-small labels, a 3 px indicator with rounded top corners, divider in `surface-variant`, state layer on hover; the count chip uses `surface-container-high`.
Banner: status containers (`*-container` with `on-*-container` text), no border, title-small.
Cards: new `Card` (elevated, filled, outlined) and `InteractiveCard` (state layer, corners morph on press). `SectionCard` and the other existing panels were not switched: they keep `surface-container-low` with a hairline, which is close to an elevated card without the shadow. I left them because changing every panel's fill changes the whole app, and I cannot look at it. Switching them is one class string in `SectionCard` if you want it.
Not built: M3 menu list, date and time pickers, bottom sheets, full-screen dialog, search bar. None are used.
Not verified: no screenshots; contrast of the new pairings follows the role pairings tested in Phase 1.
Impact: components/ui/{dialog,sheet,popover,tooltip,toaster,tabs,banner,card}.tsx, components/command-palette.tsx, routes/settings.tsx, design/cards.tsx.

## D-065 · Phase 3D: indicators (M3-3d)

Date: 2026-11-06
Spinner is now the Material circular indicator: a round-capped arc that grows and shrinks while rotating (rotation 1.568 s, arc 1.333 s), without a track. `CircularProgress` is the 48 px standalone version; the 16 px inline version is what buttons use. Under reduced motion the arc stops at a fixed length instead of collapsing to a dot.
`LoadingIndicator` (Expressive): 48 px circle (optional `primary-container` container) holding a 38 px shape that rotates and changes corner radius. This is an approximation: the real indicator morphs between polygons (cookie, pentagon and so on), which needs a path-morphing library or hand-built SVG paths; I did not add either. Revisit if it is visible enough to matter.
Linear progress (`ProgressBar`): 4 px, `primary` on `surface-container-highest`, rounded ends; tones map to the status roles; the wavy Expressive variant is not built.
`Badge`: 6 px error dot, or a 16 px count with label-small, capped at `max`+. Avatar: 40 px, `primary-container`. Status, risk, role and type pills use container and on-container roles; they stay fully rounded pills, not 8 px chips, to keep how the app reads.
Skeletons keep the existing shimmer (M3 has no skeleton spec).
Phase 3 is complete: actions (D-062), inputs (D-063), containers and overlays (D-064), indicators (D-065). Open items for later phases: menu list pattern, Radix select with menu, wavy progress, polygon loading indicator, `SectionCard` fill, indeterminate checkbox.
Impact: components/ui/{spinner,badge,avatar,status-pill,risk-pill,role-pill,type-badge}.tsx, components/charts/progress-bar.tsx, styles/tokens.css, design/indicators.tsx.

## D-066 Shell navigation and rounded controls (Phase 4)

- Window size classes: under 600px a bottom navigation bar, 600 to 839px a collapsed rail (toggle disabled), 840px and up a drawer that can collapse to a rail (persisted in `resolve-sidebar-collapsed`).
- Top app bar is 64px on `surface` with a full-radius search bar; search becomes an icon button under 640px.
- Removed `--app-zoom`, `ui-zoom`, `h-app`, `.app-root` zoom and `ScreenTooSmall`. Screens below 840px are not redesigned until Phase 7.
- Footer items (Demo, dev design/brand) are not shown in the bottom bar; reachable by the command palette.
- Per user request, text inputs and selects are fully rounded (pill); textarea uses `rounded-3xl`. Buttons already default to the round shape.

## D-067 Data components (Phase 5)

- Kept the hand-built cases table (keyboard row navigation, aria-sort) instead of moving to TanStack Table; the plan's wording did not require it and the swap adds risk without user value. Restyled to M3: 28px container, `surface-container` header at 48px, rows 64px (spacious) or 56px, state-layer hover and focus, `secondary-container` selected row with a primary edge.
- KPI card is a filled `surface-container-low` card with 28px shape; charts and the SLA ring use M3 roles (`primary`, `outline-variant`, status colors). SLA ring stroke is 3.

## D-068 Product components (Phase 6)

- Decision card, section card: filled `surface-container-low` cards, 28px shape, no border. Inner dividers use `outline-variant`.
- Trust cues keep their meaning: integrity badge is a pill in `success-container` (verified) or `error-container` (failed), so a broken chain is visible without reading text. Failure and override markers use container roles with matching on-colors.
- Evidence chip is an assist chip in `secondary-container`, 32px, with a state layer. Untrusted quote keeps a 4px left rule in `outline-variant`.
- The AI gradient (`--ai-from` primary, `--ai-to` tertiary) is kept for model steps and the confidence arc.
- Provider pill, error card and command palette selection moved to container roles in the same pass.

## D-069 Screens (Phase 7)

- All routes moved from legacy color names to M3 roles. Outlined containers (tables, panels) use `rounded-xl border-outline-variant bg-surface`; filled cards use `surface-container-low`.
- Settings gets an Appearance card (seed color, palette style, contrast, reset) backed by `useDynamicColor`. Per browser, not per user, so no API change.
- Layouts keep their existing breakpoints. Case detail's three-column grid collapses below `lg`; screens were not redesigned for phones beyond that. Revisit with compact density.

## D-070 Cleanup (Phase 8)

- Removed every legacy color alias (`--bg`, `--surface-2`, `--text-2`, `--accent*`, `--danger*`, `--border*`, shadcn names such as `card`, `muted`, `ring`) from `tokens.css`; all code uses M3 roles. Kept `--focus`, `--ai-*`, `--scrim`, `--shadow-1/2` and the duration aliases.
- `/design` and `/dev/tokens` share one swatch list in `token-data.ts` in M3 role names.
- Old fonts and Hugeicons were already gone from `package.json`. `build:prod` (offline icons) output contains no Iconify API URLs.
- README and `.example` files need no change: no new commands or env vars.
- Not verified: a visual or screen-reader pass in a browser. Contrast is covered by unit tests on generated schemes only.

## D-071 Overview and Insights from real data

- The overview and Insights screens use the design system's Dashboard and Insights components, fed by three new endpoints: `GET /overview`, `GET /insights?days=7|30|90` and `GET /audit/integrity`. Nothing new is stored. Everything is derived from `disputes`, `investigations`, `analyst_actions` and `agent_steps`.
- Daily trends are reconstructed, not snapshotted. A case counts as waiting on a person at the end of a day if it had been opened, was not yet closed, and is not currently queued or investigating. A failed case with no `resolved_at` is treated as closed at its last update. The last point is computed the same way, so it can differ from the live count by cases still being investigated.
- Days start at local midnight in West Africa Time (UTC+1, no daylight saving). The heatmap uses the same offset. A per-workspace timezone is a later change.
- Analyst agreement is approvals divided by approvals plus overrides. Escalations and message edits are not counted.
- The median resolution time switches from minutes to hours once it reaches two hours. The trend series uses the same unit.
- The integrity check verifies the hash chains of the 100 most recently finished investigations on each request, cached for a minute in the browser. It does not cover older investigations. Replace it with a stored, scheduled result when volume grows.
- `ThroughputHeatmap` keeps its generated sample grid when no `data` is passed, so the design gallery still renders. Product screens always pass real data.
- Known stale content: the entries from D-060 onward describe the reverted Material 3 migration in the old repository and do not apply to this codebase.

## D-072 Kernel schema migration (C02)

- Migration `0002_kernel_workspaces` adds `workspaces`, `api_keys`, `connections`, `tools`, `tool_versions`, `case_types`, `case_type_versions`, `cases`, `ledger_entries`, `ledger_blocks`, `ledger_anchors`, `actions`, `action_events`, `webhook_endpoints`, `break_glass_grants` and `platform_counters`. It also seeds a `ws_demo` workspace.
- The bank's double-entry table `ledger_entries` is renamed `bank_ledger_entries` (rows kept, Drizzle export `bankLedgerEntries`). The name now belongs to the append-only record that replaces `agent_steps`.
- `disputes`, `agent_steps` and `analyst_actions` stay in place. The migration is additive so the running code keeps working. K01 renames `disputes` to `cases` in the repositories and moves reads and writes onto the new tables.
- Existing business tables (`disputes`, `investigations`, `agent_steps`, `analyst_actions`, `config`, `staff`, `access_events`, `demo_cases`) get `workspace_id text not null default 'ws_demo'`. There is no foreign key on these, because SQLite cannot add a non-null reference column. The bank tables are demo data and are not scoped.
- `config` keeps `key` as its primary key for now. Per-workspace keys need a table rebuild and belong to K01.
- `investigations` gains nullable `case_id`, `case_type_version_id` and `pinned_tool_versions_json` so runs can pin versions once cases exist.
- `actions` is the new executable-action table from TRAILS.md section 11, not the old `analyst_actions` (ARCHITECTURE.md calls the old table `actions`). `analyst_actions` stays and becomes a read view over ledger entries later.
- `ledger_entries.case_id` and `seq` are nullable, because configuration, access and anchor entries belong to the workspace chain only. Case chain order is enforced by a unique `(case_id, seq)`. Workspace order by a unique `(workspace_id, ws_seq)`. Block membership is the `ws_seq` range on `ledger_blocks`, so entries are never updated to record it.
- `webhook_deliveries`, `tool_health`, `tool_checks` and `members` are not in C02. They come with the tasks that use them.
- New enums and id prefixes are in `@trails/shared`. `DEMO_WORKSPACE_ID` is used where code builds rows by hand until K01 passes a scope.

## D-073 Kernel contracts (C03)

- The contracts are Zod schemas in `apps/api/src/schemas` (tools, connections, rules, action definitions, case types, cases, ledger, settings, intake, simulator, platform, access) and route definitions in `apps/api/src/contracts`. The routes are registered in the OpenAPI document only. They have no handlers, so a call returns 401 or 404 until the named task adds one. Each operation carries `x-task` (the task that delivers it) and `x-permission` in the document. When a task lands a real route, it removes the matching entry from `contracts/` in the same commit.
- Tools are `GET` only, to match "read-only HTTP call". Widening to `POST` for search-style lookups is a compatible change later.
- A free-text tool input the model supplies must carry an `enum` or a `pattern`. Bound inputs (`from case.*` or a constant) are exempt.
- Action params bind only from `case.*`, `tool.<name>.<path>`, constants and `action.id`. `decision.*` and `evidence.*` do not match the binding pattern, so a definition that tries it fails validation. X01 still adds the grep test.
- Rule facts are limited to `case.*`, `decision.*`, `evidence.*` and `tool.<name>.<path>`. Comparison nodes allow exactly one operator.
- Case detail answers with a `view` discriminator: `full` for `cases.view_content`, `support` for the reduced shape. The support shape is strict, so any extra field fails the contract test.
- Role and permission names live in `schemas/access.ts` for now. C04 replaces `STAFF_ROLES` in `@trails/shared`. When it lands, `access.ts` should import its lists from there and the existing `/team` schemas move to the new roles.
- The contract assumes columns that C02 did not add: `kill_switch` on `workspaces`, a store for pending safety proposals (R07), intake endpoints (I02), tool health and checks (K11) and webhook deliveries (I03). Each owning task adds its migration. Dara owns the migrations file, so they come through review.
- Platform sign-in and MFA endpoints (R02) are not in the contract yet. They depend on how the operator session is issued.
- Usage counts on the platform plane are `{ value, below_threshold }`. The server hides the number when it is under the bucketing threshold.

## D-074 Workspace scope in repositories (K01)

- Every repository function that touches a workspace-owned table takes `scope: Scope` (`{ workspaceId }`, in `db/scope.ts`) as its second argument and filters on it. Inserts stamp the scope onto the row and the row type no longer accepts `workspaceId`, so a caller cannot write into another workspace. The bank tables (customers, merchants, devices, transactions, bank ledger, settlements) stay unscoped until K09 moves them behind the demo API.
- `db/scope.test.ts` reads the schema for every table with a `workspace_id` column and fails if a repository function queries one without `scope: Scope` and `scope.workspaceId`, or if code outside `db/` and `seed/` queries one directly. The same file runs two workspaces against each repository and checks neither can read or change the other's rows.
- Three lookups are deliberately across workspaces, named `...AcrossWorkspaces` and allow-listed by the test: finding a staff member by email or staff ID at sign-in (the scope comes from the row it returns) and the invite check, because `staff.email` and `staff.staff_id` remain globally unique.
- Where the scope comes from: the signed-in staff row (`AuthUser.workspaceId`, defaulting to `ws_demo` for dev and test users) is turned into `c.get('scope')` by `attachScope`. The config service and the enqueue function are created after that, per request. Services and the agent take the scope from their callers. Investigation queue messages now carry `workspaceId`. A message without one is read as the demo workspace, so jobs queued before this change still run.
- Per-workspace storage: the config cache key is `config:all:<workspace>`, and case files move to `<workspace>/cases/<id>/case-file.json` in R2. Files written under the old key are not read. The demo case files are regenerated when a case is next processed.
- Migration `0003_config_per_workspace` rebuilds `config` with the primary key `(workspace_id, key)`. It has no `PRAGMA` statements because nothing references `config`.
- "Rename disputes to cases" is not done in this task. The `cases` table from C02 is a different shape (case type, intake JSON, pinned version), so renaming the repositories now would leave two things called case, and the table swap needs case types first. The dispute repositories keep their names and move onto `cases` when K08 and K09 land. The public `/disputes` routes are unchanged.

## D-075 Connections and secrets (K02)

- Checked against the Cloudflare Workers WebCrypto page: AES-GCM and HKDF are supported with `importKey`, `deriveKey`, `encrypt` and `decrypt`. The page gives no parameter limits, so the choices follow the Web Crypto specification.
- Credentials are encrypted with AES-GCM, a 256-bit key and a random 12-byte nonce per write. The key is derived with HKDF-SHA256 from the Worker secret `SECRETS_MASTER_KEY` with `workspace:<id>` as the info value, and it is created non-extractable. The workspace id and connection id are the additional authenticated data, so a ciphertext copied to another connection or workspace fails to decrypt. The master key must be at least 32 characters. Without it the API answers 503 `secrets_not_configured` and stores nothing.
- Changing `SECRETS_MASTER_KEY` makes every saved credential unreadable (the API answers 500 `secret_unreadable` and the admin enters it again). There is no key versioning yet. Add a `key_version` column before the first rotation is needed.
- Secrets are write-only. Create and `PUT /connections/{id}/secret` accept one, no response contains one or the ciphertext, and only `readCredential` in `services/connections.ts` decrypts. The gateway (K04) uses that function.
- Egress is checked by `security/egress.ts`: https only, no credentials in the URL, default port only, private and reserved ranges refused (loopback, RFC 1918, link-local including the metadata address, CGNAT, multicast, documentation ranges, IPv6 unique-local and link-local, and IPv4 mapped into IPv6) and the host must be on the connection's allow-list by exact match. Disguised loopback forms (`2130706433`, `0x7f000001`) are normalised by the URL parser before the check. The check runs on create, on update and on every test call, and calls use `redirect: manual` so a redirect cannot leave the allow-list.
- A hostname that resolves to a private address cannot be detected from a Worker, because there is no DNS lookup. Workers cannot reach private networks without a tunnel, which is the control for that case. The "private connection through a tunnel" option in the spec is not built. Private ranges are refused for every connection until it is.
- The live routes are guarded by the existing `settings.edit` permission (admin only). They move to `connections.manage` when C04 lands. Creating or changing a connection does not write a ledger entry yet. That comes with the ledger writer (L05).
- `tools_using` counts active tools whose current version names the connection, using `json_extract` on the stored definition. It is 0 until K03 creates tools.
- The six connection operations moved from `contracts/` to `routes/connections.ts`. `SECRETS_MASTER_KEY` is in the README table and `.dev.vars.example`. Uploading it as a Worker secret is part of the deploy task (Z05).

## D-076 Tool definitions as data (K03)

- A tool is a `tools` row (name, status, pointer to the current version) plus append-only `tool_versions` rows. A version holds the canonical JSON of the whole definition and its SHA-256. Nothing updates or deletes a version. Saving a changed definition adds version N+1 and moves `current_version_id`. Saving a definition identical to the latest version returns that version and adds nothing. Two writers racing for the same version number hit the unique index and one gets 409.
- A new version cannot rename the tool, and its connection must exist in the workspace. A duplicate tool name answers 409.
- Model-supplied values never choose a host, path or header. `gateway/inputs.ts` accepts only declared, non-bound inputs, checks type, enum, a full-match pattern and a length (200 by default), and refuses empty values, `.`, `..` and control or bidirectional characters. `gateway/request.ts` percent-encodes every path value, takes the origin and path prefix from the connection's base URL, builds the query only from declared bindings, and fails if the final URL has a different origin, userinfo, a fragment, or a different number of path segments than the template.
- The query binding gained `{ input: <name> }` so a declared model input can fill a query value. It is validated against the input list. Bound inputs (`from case.x` or a constant) cannot be set by the model.
- Live routes: list and get need `cases.view`, create and publish need `settings.edit` until C04 brings `tools.manage`. Health is `unknown` with no checks until the prober (K11). `testTool` and `importToolFromCurl` stay contract-only until K13.
- `isUniqueViolation` moved to `db/errors.ts`. `canonicalJson` and `sha256Hex` still come from `agent/audit.ts` until the ledger module (L01) replaces them.

## D-077 Tool gateway pipeline (K04)

- `gateway/run.ts` `callTool` is the only code that sends a request to a customer API for a tool. Steps: check the tool is active and its connection matches, resolve inputs (`gateway/inputs.ts`), build the URL (`gateway/request.ts`), check egress, decrypt the credential with `readCredential`, apply the per-minute limit and circuit breaker, call, cap the size, parse, shape and mask (`gateway/shape.ts`), wrap as untrusted. It never throws for upstream problems. It returns a record with `ok`, a coded error and a fixed message, so a failure never carries upstream text or the credential.
- Calls are GET only, with `redirect: manual` (any 3xx is refused), a per-attempt timeout from the tool's `limits.timeout_ms`, and up to 2 retries (250 ms, 750 ms) on network errors, timeouts, 429 and 5xx. 401, 403, 404 and other 4xx are not retried.
- The body is read as a stream and stops at `response.max_bytes`. A larger `content-length` is refused before reading. `output_hash` is the SHA-256 of the full raw body, computed before any selection, masking or truncation. `input_hash` is the SHA-256 of the canonical JSON of the resolved inputs (model arguments plus bound values).
- Only declared `response.fields` reach the model. Output is a flat object keyed by field path. Masks: `email` (`a***@domain`), `phone` and `last4` (`****1234`), `account` (`****` plus last four digits), `full` (`[redacted]`). Strings over 500 characters are cut. A declared field that is missing, an object, the wrong kind, or outside its enum is reported in `drift` and the model is told. Undeclared fields are dropped.
- `model_text` is `<untrusted>` JSON, with tag breakouts removed by the existing `untrusted` helper. The record carries `tool_version_id` and `definition_hash` so the ledger writer (L-series) can reference the exact version used.
- The circuit breaker (5 consecutive failures opens it for 30 s) and the rate limiter are in memory per Worker isolate, keyed by workspace and tool. They are a safeguard, not a global limit. The shared state arrives with tool health (K11). 404 does not count as a failure.
- "Authorise" (that the case type may use this tool) is the caller's job and arrives with K05, which only passes tools from the case type version. The private-connection tunnel option is still not built (D-075).

## D-078 Generic agent loop (K05)

- `agent/loop.ts` no longer knows any tool, outcome or prompt text. `runAgent` takes a system prompt, a user message, a `ToolRuntime` (tool definitions plus a `run` function) and a `DecisionSpec` (the submit tool, a parser, and a fallback decision). The turn limit, nudge, forced final call, per-step hash chain, token counts and investigation row are unchanged.
- Case types feed it through three new modules. `agent/composer.ts` builds the system prompt from the case type's instructions and outcomes and the user message from its intake fields. String fields without a pattern, and any field marked `free_text`, go inside `<untrusted>` tags, and fields marked `sensitive` are left out of the prompt. `agent/caseTypeDecision.ts` generates the `submit_decision` schema with the outcome enum taken from the case type, and a fallback decision with confidence 0 and the first outcome that is not auto-eligible. `agent/gatewayRuntime.ts` turns each tool in the case type into a function definition (only the inputs the model may supply, a "Returns" list from the declared fields, a capped example) and runs calls through the gateway. A tool not in the case type answers `tool_unavailable`. This is the authorisation step of the gateway.
- Step output for a gateway call is the call record without `model_text`: masked fields, `input_hash`, `output_hash`, `tool_version_id`, `definition_hash`, drift, status and error code. The model sees `{step_id, ok, result}` where `result` is the untrusted-wrapped text.
- The generated decision has outcome, confidence, risk level, `fraud_suspected` (default false), reasoning, evidence and customer message. The dispute-only fields `classified_type` and `recommended_action` stay in the legacy decision and go away when disputes become a case type (K08/K09).
- The current dispute flow still runs through the generic loop by way of `agent/legacy.ts`, which wraps the nine in-process tools, the old prompt and the old decision schema. `queue/process.ts` uses it. The existing loop tests run against that adapter unchanged apart from setup. `agent/generic.test.ts` covers a generated case type with gateway tools. `investigations` already has `case_type_version_id` and `pinned_tool_versions_json`; the loop now fills them when given.
- The loop still writes `investigations.dispute_id`, which has a foreign key to `disputes`. That moves to `case_id` with K08/K09.

## D-079 Evidence with field paths (K06)

- An evidence entry can now carry `path` (a field the tool returned) and `quote` (its value). `validateEvidence` resolves the step, requires the call to have succeeded, then looks the path up in the stored output: first as an exact key of the flat gateway output (`customer.account`), then as a dotted or indexed path into older nested results (`settlement.status`, `rows[0].n`). A quote must equal the stored value (numbers by value, booleans by `true`/`false`, strings trimmed). A missing path or a mismatched quote makes the evidence invalid.
- If the stored result was cut for size (`truncated`), a path cannot be verified, so it is invalid rather than assumed true.
- The generated case type decision schema requires `path` on every evidence entry, and the validator takes `requirePath` for callers that want to enforce it again. The legacy dispute decision keeps `path` and `quote` optional, so the current flow behaves as before. Policy treats invalid evidence as needs review, as it did.

## D-080 Rule evaluator and guardrails (K07)

- `rules/evaluate.ts` evaluates the rule tree (`all`, `any`, `not`, `eq`, `neq`, `gt`, `gte`, `lt`, `lte`, `in`) over `case.*`, `decision.*`, `evidence.*` and `tool.<name>.<path>` facts. Rules run in order and the first match wins. If none match, the rule set's default applies. The result carries a trace of every rule tried and the facts each one was missing.
- A comparison against a fact that does not exist, or is not a plain value, never matches, and a rule that touched a missing fact never matches, even under `not` or `neq`. Missing data cannot make a rule pass. Number operators on non-numbers are false.
- `rules/decide.ts` applies the guardrails after the rules: `invalid_evidence`, `outcome_not_auto_eligible`, `recommend_only_workspace`, `shadow_workspace` and `required_tool_red`. They are code, not rules, so no rule set can switch them off. If any fires, the disposition is `needs_review` whatever the rule said, and the reasons are the rule's reason followed by every guardrail that fired. Amber and unknown tool health do not trip `required_tool_red`.
- `rules/facts.ts` builds the facts: the case fields, the decision without free text (reasoning, message, evidence list), evidence `count`, `valid` and `distinct_steps`, and for each tool the output of its last successful call.
- The old policy is not removed yet. The running dispute flow still calls `agent/policy.ts` and the `policy.*` config keys, and the web console edits them. Removing them now would break that flow before a dispute case type exists to carry the rules. The test `rules/rules.test.ts` writes the old policy as one rule plus guardrails and checks it against `applyPolicy` on 3,072 combinations (four configs, every type, action, outcome, fraud flag, confidence, amount, evidence count and validity): identical dispositions. `policy.ts`, `policy.test.ts` and the `policy.*` keys are deleted when the dispute flow moves to a case type (K08/K09).

## D-081 Case types and versions (K08)

- A case type is a `case_types` row (key, name, pointer to the current version) plus append-only `case_type_versions` rows holding the canonical JSON of the definition and its hash. Publishing a changed definition adds version N+1 and moves the pointer. An identical definition returns the latest version unchanged. The key cannot change, and a duplicate key answers 409. The API has no way to edit or delete a version.
- A definition is accepted only if every tool it names exists and is active in the workspace, every `tool.<name>` fact in its rules names a tool the case type uses, and every `case.<field>` fact names an intake field.
- Live routes: list and get need `cases.view`, create and publish need `settings.edit` until C04 brings `case_types.manage`. `open_cases` counts cases of the type that are not resolved, rejected, escalated or failed.
- `pinCaseTypeForInvestigation` reads a case type version and records the current version id of each tool it uses. Its result goes straight to `runAgent` (`caseTypeVersionId`, `pinnedToolVersions`), so an investigation row shows the exact case type version and each tool version, and later edits to either do not change what the row says. It refuses with 409 if a tool is archived or missing.
- Disputes still use the in-process flow. The `cases` table, its intake and the swap from `disputes` to cases happen with K09, when the demo bank API and the `failed-withdrawal` pack exist to give the first real case type something to run.

## D-082 Demo bank API and the failed-withdrawal pack (K09, part 1)

- `demoBank/app.ts` serves the eight lookups the in-process tools used to answer, as GET endpoints under `/v1` (transaction, customer profile, customer history, ledger, settlement, device and location, merchant, related transactions). It reads the existing bank tables and is not mounted on the public router. `createDemoFetch` routes calls for the host `demo-bank.example` into it in-process and passes every other host to the real `fetch`. That is how a Worker "calls" its own demo bank without a network hop, and it still goes through the gateway: egress check, input binding, masking, hashing. The `.example` host is reserved, so it can never resolve to a real server.
- Every endpoint takes `customer_id` and refuses (404) a transaction or customer that is not that customer's. The tool definitions bind `customer_id` and `transaction_id` from the case, so the model cannot read another customer's records even if a tool result tells it to. Only `get_merchant_info` (merchant id) and `find_related_transactions` (window of 10, 30, 60 or 1440 minutes) take model input.
- The gateway returns scalar declared fields, so lists are exposed as fixed indexed fields (up to 8 history rows, 4 ledger entries, 5 related transactions). The old tools returned up to 20 rows. The limit is in the pack, not the code, and can be raised there.
- A new `name` mask (`Ada L.`) joins the tool mask kinds. Counterparty names are masked by the gateway now, not by the API.
- A pack is a JSON-shaped object (`packs/failedWithdrawal.ts`): a connection, tool definitions with samples, and a case type. `POST /packs/{key}/import` (admin) creates the connection if it is the demo host and none exists, creates or versions each tool, then creates or versions the case type. Importing twice is safe and adds no versions. A pack whose connection is not mapped to an existing one answers 409 with `missing_connections`. `GET /packs` lists packs and whether each is imported.
- The case type has six outcomes (`reverse_debit`, `refund_duplicate`, `escalate_unauthorised`, `escalate_non_delivery`, `reject_legitimate`, `manual_review`) and rules in the same order as the old policy: fraud, value cap (5,000,000 kobo), low confidence (below 0.9), thin evidence (fewer than 2), then auto-resolve for the two auto outcomes. Guardrails come on top.

## D-083 Disputes run on the failed-withdrawal case type (K09, part 2)

- `processDispute` now investigates through the `failed-withdrawal` case type: it imports the pack for the workspace if it is missing, pins the current case type version and each tool's current version, composes the prompts, runs the generic loop with gateway tools against the demo bank, validates evidence with paths required, and decides with the rules plus guardrails. The eight in-process tool files, the old prompt builder, the legacy decision schema and `agent/policy.ts` are deleted. `mask.ts` moved to `gateway/mask.ts`.
- The `disputes` table, its status values, the investigation columns (`outcome`, `recommended_action`, `policy_reasons_json`) and the `classified_type` on a dispute are unchanged, so the web console and the executor keep working. `agent/disputeFlow.ts` maps a case type outcome to those values (`reverse_debit` becomes classified `failed_transfer_debit`, agent outcome `auto_resolve`, action `reverse_debit`, and so on).
- The `policy.*` settings still work. `rulesWithConfig` overlays the value cap, the confidence threshold, the minimum evidence and the auto and review types onto the matching rules of the pack, and `policy.execution_mode` feeds the `recommend_only` guardrail. The settings move into the rules themselves when the console edits rules (Ridwan's side), and the keys go then.
- Reasons are now the first matching rule's reason followed by any guardrails, instead of every old check that failed. A rejection shows `rejection_needs_confirmation` and an escalation shows `agent_escalated`, each followed by `type_not_auto_eligible` because those outcomes are not auto-eligible. The reason values stay inside the existing set, so nothing in the API or console changes shape.
- Case type definitions can name a `fallback_outcome`, used when the agent reaches no decision (the pack uses `manual_review`).
- Parity check: the 40-case eval run with the expected-answer provider (`scripts/eval.test.ts`) still reports 100% classification and disposition accuracy on the new path, and the process, consumer and route tests pass with only their scripted decisions rewritten to the new shape (`test/packDecision.ts` converts the old shape).
- The old policy tests became `agent/disputeFlow.test.ts`, one case per behaviour, run against the real pack rules and config overlay. The 3,072-combination equivalence test against `applyPolicy` was removed with `applyPolicy`. It passed before the removal.

## D-084 Eval parity (K10)

- The 40-case acceptance run (`scripts/eval.test.ts`, the expected-answer provider through the real pipeline and `runEval`) gives 100% classification, 100% disposition and 100% evidence validity on the new kernel, the same as when it was written. It runs the gateway, the demo bank, the generated decision schema, the evidence check with paths, and the rules.
- A live-model run was not done in this session, so the earlier live numbers (classification 100%, disposition 97.5%, evidence validity 97.5% on qwen3.6) are not re-measured. What changed for a live model: tools take no arguments for bound inputs, evidence entries must carry a `path` from the tool's Returns list, and outcomes are the six case type keys. Evidence validity is the number most likely to move, because a model that cites a path that is not in the result now fails validation. Run `pnpm eval --profile onprem` against `wrangler dev` and record the result here before calling K10 closed.

## D-085 Tool health (K11)

- `health/state.ts` is the state machine from the architecture: unknown to green on the first clean pass; green to amber on drift or slowness; green, amber and unknown to red after three failures in a row; amber to green after three clean passes in a row; red to amber on the first working call and to green after three clean passes. A pass that drifts or is slow is not clean, and it resets the clean count.
- A call counts as slow when it takes more than 75% of the tool's `timeout_ms`. Drift is any declared field that is missing, the wrong kind or outside its enum. `not_found`, bad arguments, rate limits and an open circuit do not count for or against a tool, because they say nothing about whether the API works.
- `tool_health` holds the current state per tool and `tool_checks` the last 100 checks per tool (older rows are deleted when a new one is written). Migration `0004_tool_health`. Hourly rollups and notification on a state change are not built yet; notifications arrive with the webhooks work.
- Probes: a cron trigger runs every minute (`triggers.crons` in `wrangler.jsonc`, handler `scheduled` in `index.ts`). For each workspace it calls every active tool that has `health` configured and is due (`interval_seconds`, default 300) with the tool's `probe_input`, through the gateway. Bound inputs read their case field from the same `probe_input`, so a probe supplies the values for both. It runs up to 20 probes per workspace per minute, inline rather than through a queue. The demo pack tools have no probe configured yet.
- Passive signal: every gateway call made during an investigation is recorded as a check with source `investigation`.
- Gating: for a required tool of the case type, a red state forces the disposition to `needs_review` with the reason `execution_blocked` (the existing reason, since the console already labels it). The old plan to hold the case in a `waiting_on_tool` state and retry is not built; a held case goes to review, where an analyst can retry.

## D-086 Simulator (K12)

- `POST /case-types/{id}/simulate` (admin, `settings.edit` until C04) replays a draft rule set over stored completed investigations of that case type, newest first, up to `limit`. For each one it rebuilds the facts from the stored decision (the `submit_decision` call in the model step), the stored tool outputs and the dispute, re-checks evidence from the stored steps, and runs both the published rules and the draft through the rules plus guardrails. It reports every row's before and after, which flipped, and counts by disposition.
- It reads only the database. It makes no customer API call and no model call, and a test asserts `fetch` is never called. Workspace-recorded settings such as `recommend_only` are not applied, so it compares rule sets, not mode.
- A case type version is not chosen: the comparison baseline is the current published version's rules. Replaying a whole draft case type version (tools or intake changes) is not built, since only rules can change a disposition without a new investigation.

## D-087 API keys and idempotent case creation (I01)

- Keys look like `trk_live_` plus 43 URL-safe random characters (256 bits). Only the SHA-256 is stored (`key_hash`, unique), with the first 15 characters kept as a visible prefix. The secret is returned once by `POST /settings/api-keys`. Create, list and revoke need `settings.edit` for now (`api_keys.manage` after C04). Revoking sets `revoked_at`; a revoked key stops working at once. `last_used_at` is updated at most once a minute.
- A key is accepted only as `Authorization: Bearer` on `POST /cases`. A `trk_` token on any other route answers 401, so a leaked key cannot read or change anything else. The key identifies the workspace, so looking it up is a deliberate cross-workspace read (`findActiveApiKeyByHashAcrossWorkspaces`, allow-listed in the scope test).
- `POST /cases` needs an `Idempotency-Key` header (8 to 120 characters). It validates the intake against the current case type version (unknown fields refused, required fields, whole numbers for `integer` and `money_minor`, enum, full-match pattern, length, dates) and stores a `queued` case pinned to that version with `due_at` from the SLA. The first call answers 201. A repeat with the same key and the same content answers 200 with the same case and `created: false`. The same key with a different case type or content answers 409. A race on the unique index resolves to the first case. The 429 in the contract (rate limiting) is not built.
- Not done: nothing picks up a `queued` row of `cases` yet. Investigation still runs on `disputes`, whose rows `investigations.dispute_id` and the executor point at. Connecting the two (starting an investigation from a case and moving the executor, the console and `investigations.case_id` over to cases) is the remaining part of the disputes-to-cases move and is needed before the end-to-end run (Z01).

## D-088 Intake mapping and CSV import (I02)

An intake endpoint maps a provider payload to a case type's intake fields by dotted paths, with optional defaults, an event filter and an idempotency path. Strings are coerced to numbers and booleans where the field type needs it. Each endpoint has a `whsec_` signing secret, shown once and stored sealed with the workspace key. The public `POST /api/v1/intake/{id}` skips staff auth and checks `x-trails-signature: sha256=<hmac of the raw body>`. A new delivery returns 201, a repeat 200, a filtered event 202. Without an idempotency path the key is the body hash. CSV import takes up to 1000 rows, supports a column map, keys rows as `csv:<hash>` so reruns are safe, and returns per-row rejections. Cases still land in `queued`; see D-087 for the bridge to investigations.

## D-089 More packs (I04)

`payment-not-credited` and `chargeback-response` reuse the demo bank tool definitions from `failed-withdrawal` (same names, so importing several packs is idempotent) and differ in instructions, outcomes and rules. Tests import each and run a seeded case (failed transfer, non-delivery) through the gateway against the demo bank. Only the failed-withdrawal pack is wired to the dispute executor; the others run through the generic loop until cases replace disputes (D-087).

## D-090 Mock API for the web track (C05)

- `VITE_MOCK=1 pnpm dev` swaps `apiFetch` for an in-memory handler set in `apps/web/app/mocks`. No new dependency: MSW would add a service worker and a package for something one function can do. The swap to the real API (W10) is deleting the branch in `fetcher.ts` and the `mocks` folder.
- Handlers enforce the same permission and plane checks as the contract, so a role that should get a 403 gets one. A test reads the generated client and fails if any new endpoint has no mock route. Four sign-ins are offered on the login page: admin, a second admin, analyst, support, and a platform operator.
- The mock ledger can be broken from the ledger page (mock mode only) to show the break state.

## D-091 Enabling auto-resolve and auto-execution shows a replay first

- The enable dialog replays recent decided cases against today's published rules through the simulator and reports how many would resolve without a person, then lists the shadow log. The agreement figure is the share of replayed cases that auto-resolve, because the contract has no analyst-agreement number yet.
- The shadow log is read through the approvals endpoint, which needs `actions.decide`. An admin does not have it by default, so the dialog says so instead of showing an empty log. Raised with Dara: either a read-only shadow log for admins or an agreement rate in the safety settings response.

## D-092 Contract gaps found while building the screens

- `CaseTypeVersion`, `LedgerBlock` and `LedgerBreak` generate as `X | null` because the schema is registered nullable and reused. The screens narrow with `NonNullable`. The schemas should be registered without `.nullable()` and made nullable at the use site.
- `CaseListItem` carries `confidence`, `disposition` and `pending_action` for every role. Support should receive a list item without them, as it does for case detail. The mock returns nulls for support until the contract changes.
- Analysts cannot list a case type's outcomes (`case_types.manage` only), so the override dialog takes the outcome key as text.
- Members and roles still use the old `/team` endpoints with `viewer`. They move to `support` when the member endpoints are in the contract.

## D-093 Cases are investigated through the queue (bridge)

- A new case (from `POST /cases`, the intake webhook or CSV import) sends `{ workspaceId, caseId }` to the investigation queue. The queue message now carries a `caseId` or a `disputeId`, never both. A failed send is logged and does not fail the create, because the case stays `queued`.
- `investigations.dispute_id` is nullable and `investigations.case_id` is used for cases. `outcome_key` holds the case type's own outcome key, since the old `outcome` and `recommended_action` columns only fit the dispute outcomes. Migration `0006` rebuilds the table to drop NOT NULL.
- `investigateCase` runs the version the case was created on (not the current one), pins tool versions, runs the loop through the gateway, validates evidence, and decides with the rules and guardrails. Auto-resolve sets the case to `resolved` by `agent`, anything else to `awaiting_review`, retries exhaust to `failed`. No action is executed yet: that is the actions work on `feat/ledger-actions-roles`, and `ws_seq` in the trace mirrors the step `seq` until the ledger exists.
- `GET /cases/{id}/trace` (permission `cases.view` until the new roles land) returns the latest investigation. The audit list stays dispute-only until the console moves to cases (case investigations are read through the trace). The dispute path is unchanged.
- Facts come from the stored intake plus `amount_minor`; the demo bank host is answered in-process, as for disputes.

## D-094 Session from the staff role (stopgap for R03)

The web shell reads `GET /session` for its plane, role and permissions, and the real API did not serve it, so every screen came up empty with `VITE_MOCK=0`. `/session` now answers from the signed-in staff row: `viewer` becomes `support`, and each role gets a fixed permission set (admin everything in the workspace plane, analyst the case and ledger permissions, support status only). `mfa_verified` is true and the session lasts an hour. Workspace flags come from the `workspaces` row. This is a stopgap: the roles work (C04, R03) replaces the mapping. Still 404 and needed by screens: cases list, approvals, ledger, settings and platform endpoints, `/metrics/workspace` and `/tools/import-curl`.

## D-095 Platform checks (C01)

Checked against Cloudflare's documentation on 10 November 2026. Numbering starts at D-095 because `feat/kernel` already uses D-086 to D-094.

- **Ed25519 in Workers Web Crypto: yes.** The supported-algorithms table lists `Ed25519` for sign, verify, generateKey, importKey and exportKey, as specified by the Secure Curves API, with no compatibility flag (https://developers.cloudflare.com/workers/runtime-apis/web-crypto/). Blocks are signed with `Ed25519`. We use the standard name, not the legacy `NODE-ED25519`. The private key is imported as PKCS8, because the same page says raw import of private keys is not supported. The ECDSA P-256 fallback is not built. `signing_algorithm` is stored on every block and key, so another algorithm can be added without changing old blocks. Not yet done: the signing tests run on Node's Web Crypto, so run one seal under `wrangler dev` before L06 is called finished.
- **Durable Objects for ordered appends: available, not used.** SQLite-backed Durable Objects are on the Workers Free plan and run under local `wrangler dev` (https://developers.cloudflare.com/durable-objects/platform/pricing/, https://developers.cloudflare.com/durable-objects/). TRAILS.md section 12 says to use one per workspace if this check confirms it. We use the fallback anyway: the unique index on `(workspace_id, ws_seq)` with a bounded retry, as steps do today. Reasons: the entries live in D1, and a write to D1 from inside an object is a network call that the object's input gate does not cover, so the unique index would still be what guarantees the order; the object would add a class, a binding, a migration in the deploy script and a second runtime for tests, and law 15 asks for a use case that forces a new part. If retries show up under load, an object in front of the writer is a change inside the ledger module only. Raise with Dara at review.
- **R2 retention: yes, as bucket locks.** A lock rule stops objects under a prefix from being deleted or overwritten for a number of days, until a date, or indefinitely. Rules are set on the bucket through the dashboard, Wrangler or the API, not per object from the Worker (https://developers.cloudflare.com/r2/buckets/bucket-locks/). The write-once anchor is therefore: write each head to `anchors/<workspace>/<block_no>.json` in a bucket whose `anchors/` prefix carries an indefinite lock rule added at deploy time. Anyone who can edit the bucket configuration can remove the rule, so this anchor is weaker than the customer webhook and is described that way. It stays optional and is item 4 on the cut list. The webhook anchor is the main one.
- **Private APIs: Workers VPC, documented only.** A Cloudflare Tunnel (`cloudflared`) runs inside the customer's network, each target is registered as a VPC Service, and the Worker reaches it through a `vpc_services` binding with `env.BINDING.fetch()` (https://developers.cloudflare.com/workers-vpc/). A binding names one service and is set in the Wrangler configuration, so this fits the single-tenant deployment directly. A hosted multi-tenant deployment would need one binding per private service, or a VPC Network binding scoped to a tunnel. Nothing is built. The gateway's rule that a private host needs a connection marked private stays as it is.

## D-096 Permission set and guard types (C04)

- `packages/shared/src/access.ts` holds the four role names, the 29 permission names the contract already used, one fixed bundle per role, and `checkAccess(principal, plane, permission)`, which answers `unauthenticated`, `wrong_plane` or `missing_permission`. `schemas/access.ts` now takes its lists from there, as D-073 asked. The exported API document is unchanged.
- The bundles follow TRAILS.md section 11. An admin has no `decisions.override` or `actions.decide`, so the person who writes the rules does not approve their output, and no `values.reveal`, which the document gives to analysts only. The stopgap in `services/session.ts` on `feat/kernel` gives an admin every workspace permission. When both are on `main`, the session should read `permissionsOf` (R03).
- Not replaced yet: `STAFF_ROLES` (`admin`, `analyst`, `viewer`) and the six old permissions stay in `permissions.ts`. The handlers, the `staff` rows, the `/team` endpoints and the team screen all use them, so swapping the list alone would break what runs today. R03 moves the handlers to the new permissions and `viewer` rows become `support` in a migration then. `checkRoleChange` accepts both sets of roles until that happens.

## D-097 Ledger encoding, Merkle tree, blocks and keys (L01 to L03)

Pure functions in `apps/api/src/ledger`. No new dependency: SHA-256 and Ed25519 come from Web Crypto.

- **Canonical JSON, version 1.** Keys sorted by UTF-16 code unit, no whitespace, strings and numbers written as `JSON.stringify` writes them, `undefined` properties dropped, nulls kept. NaN, infinities, `undefined` inside an array, bigint and anything that is not a plain object or array are refused, because they have no single encoding.
- **Entry hash.** SHA-256 over the canonical JSON of the fifteen fields in TRAILS.md section 12, under snake_case names, plus `record: "trails.ledger.entry"`. Every hashed record carries its record type and `encoding_version`, so an entry hash cannot be passed off as a block or key hash. A field that is absent is written as `null`. An entry outside a case has a null `case_id` and `seq` and the zero hash as `prev_hash`.
- **Value hashes.** `input_hash`, `output_hash` and `payload_hash` are SHA-256 over the canonical JSON of the full value, taken before anything is shortened or masked.
- **Vectors.** The expected hashes in the tests were computed with Python's `hashlib` and `json`, not with this code.
- **Merkle tree.** A leaf is SHA-256 of byte `0x00` followed by the 32 bytes of the entry hash. A node is SHA-256 of byte `0x01` followed by the left and right hashes. An unpaired node is carried up unchanged, which gives the RFC 6962 tree shape and never duplicates a leaf. A proof is a list of sibling hashes with their side, and it is checked against the sides that the leaf index and leaf count imply. The proof does not bind the leaf count on its own. The signed block header does, through the entry range.
- **Block hash.** TRAILS.md wrote the fields joined with `|`. It is implemented as SHA-256 over the canonical JSON of the same fields (`record`, `encoding_version`, `workspace_id`, `block_no`, `prev_block_hash`, `first_ws_seq`, `last_ws_seq`, `merkle_root`, `sealed_at`), the same way as an entry, so there is no delimiter to confuse. TRAILS.md and ARCHITECTURE.md are updated to say so.
- **Signatures.** Ed25519 over the 32 bytes of the block hash. Signatures and public keys are lowercase hex. The private key is PKCS8 in base64, which is the form the Worker secret will take in L06. The signing tests include RFC 8032 test vectors 1 and 2.
- **Keys and rotation.** A key id is `key_` plus the first 32 hex characters of the SHA-256 of the public key, so an id cannot be attached to a different key. A new key is announced by a key record (id, algorithm, public key, `valid_from`, previous key id) whose hash the previous key signs. A block is accepted only from the key that was current at its `sealed_at`. TRAILS.md said rotation "seals a block that announces the new key, signed by the old one". The signed key record is that announcement, and L06 also writes it as a `config_change` entry so it is sealed like everything else. The contract's `SigningKey` needs `previous_key_id`, `rotation_signature` and `encoding_version`. They are added with the proof endpoint in L07.

## D-098 Offline verifier (L04)

- `scripts/verify-ledger.mjs` is one plain JavaScript file that imports only `node:crypto`, `node:fs`, `node:url` and `node:util`. A test fails if it imports anything else or mentions a network API. Run it with Node 20 or newer: `node scripts/verify-ledger.mjs bundle.json`, with `--root-key <key_id>` to pin the first signing key, `--anchors <file>` to compare blocks with heads the auditor received by webhook, and `--json` for machine output. Exit code 0 is verified, 1 is a failed check, 2 is a file or command that could not be read.
- It is a second implementation on purpose. It does not import the ledger module. The tests build bundles with the TypeScript module and check them with the script, so the two have to agree on every hash.
- It checks, in order: the key chain; each entry's hash, case, sequence, `prev_hash` and timestamp; the workspace chain where two entries of the case are adjacent in the workspace; each block's hash, signing key, signature and link to the block before it; each inclusion proof against its block's Merkle root; the anchors in the bundle; and any heads the auditor supplies. It prints the first break with the reason and the entry or block. The reasons are the contract's `BREAK_REASONS` plus `bundle_malformed`, `key_chain_invalid`, `foreign_entry`, `block_hash_mismatch` and `missing_proof`.
- The bundle is the contract's `ProofBundle`, version 1, with the three key fields from D-097. `buildProofBundle` in the ledger module produces it. The proof endpoint (L07) will call that function.
- What a single bundle cannot show, stated plainly. It holds one case, so the workspace chain is only checked between neighbours that are both in the bundle. The rest is covered by inclusion in a signed block. If the newest entries of a case are removed together with their proofs, what is left is a shorter history that still verifies. The server-side verify (L07) and the customer's own copies of `case.*` and `ledger.sealed` events are what catch that. Entries not yet sealed are linked by hash but carry no signature, and the verifier says how many there are. The first key is the root of trust. The verifier prints its id, and the auditor has to get the expected id from somewhere other than the bundle.

## D-099 Ledger writer (L05)

- `apps/api/src/ledger/writer.ts` is the only code that creates ledger entries. Callers pass facts (kind, case, investigation, tool, input, output, payload). The writer reads both chain heads, assigns `seq`, `ws_seq`, `prev_hash`, `ws_prev_hash`, the timestamp and the hashes, and inserts the row. `appendStep` is the thin wrapper the agent loop and the queue use; it maps step kinds `system`, `model` and `tool` to ledger kinds `system`, `model` and `tool_result`.
- **Serialising.** Per C01 there is no Durable Object. Appends for one workspace run through an in-process queue, and the unique indexes on `(workspace_id, ws_seq)` and `(case_id, seq)` are the real guard: a unique violation re-reads the heads and retries, up to 16 times, then fails with `LedgerAppendError`. Two Worker isolates can therefore race, and one of them retries. They cannot both write the same `ws_seq`.
- **Timestamps.** An entry is never dated before the entry it follows. A clock that is up to 5 seconds behind is clamped to the previous timestamp. A clock further behind is refused with `LedgerOrderError`, and nothing is written.
- **Stored values.** `input_json` and `output_json` are canonical JSON shortened to 4096 bytes. The hashes are taken over the full value before shortening, so a shortened row still verifies against its hash. `verifyInvestigationChain` and `checkStoredEntry` accept a shortened value and check everything else.
- **Steps.** `repos/steps.ts` is a read-only view over `ledger_entries`. It renumbers `seq` from 1 within an investigation so the agent, evidence validator, simulator and trace keep their API. The tool-call id the model sees is now the ledger record id (`lgr_...`). `agent/audit.ts` and its test are removed. The old `agent_steps` table is no longer written.
- **Analyst actions.** Each approve, override, escalate, edit and retry appends an `analyst_action` entry after its database change commits, with the action id, dispute, actor, action, override action and reason as the payload. The `analyst_actions` table stays as the read model for the metrics, insights and audit list that already query it. It is not yet a view over the ledger, and the entry is written after the batch, not inside it, so a crash between the two leaves an action without an entry. Disputes have no `case_id` yet, so these entries sit in the workspace chain only. Both gaps close when disputes move onto cases (K-track) and the sealer's sweep (L06) is in place.
- **Append-only test.** The grep test already refused UPDATE and DELETE against the ledger tables. It now also checks that the ledger repository exports no update, delete or upsert function.

## D-100 Sealer job (L06)

- **Cron, not a queue.** The task said queue job. The Worker already has a minute cron and no queue for ledger work, and sealing one workspace is a few reads and two inserts. `runSealer` runs from the cron (`ledger/scheduled.ts`) over every workspace. A queue adds a binding, a dead-letter queue and a message type for no gain until a workspace is too big for one run, and `sealWorkspace` already caps a run at 20 blocks. Change this if one cron run stops being enough.
- **Triggers.** A block seals when the unsealed run reaches `LEDGER_SEAL_MAX_ENTRIES` (default 500), or when its oldest entry is `LEDGER_SEAL_MAX_AGE_SECONDS` old (default 300). A workspace with no unsealed entries seals nothing, so there are never empty blocks, and `sealBlock` itself refuses an empty list. Because the cron is a minute, the count trigger can overshoot by a minute of traffic, which only makes the next block larger by that much up to the limit; a block never holds more than the limit.
- **Key storage.** The private key is a Worker secret, `LEDGER_SIGNING_KEY` (PKCS8 base64). `scripts/ledger-keygen.mjs` makes one. There is no key table. Each workspace announces the keys it uses in its own chain as `config_change` entries with `tool = ledger.signing_key`, whose output is the key record. The proof bundle (L07) reads the key chain from there, so a key cannot be added or swapped without changing the sealed chain. The announcement is appended just before the block that it signs, so it is sealed by that block.
- **Rotation.** A new key is announced only when the previous private key is also supplied (`LEDGER_SIGNING_KEY_PREVIOUS`), because the previous key signs the new key's record. If the key in the secret is new to a workspace that already has one and the previous key is missing, that workspace is not sealed and the run logs `seal_failed`. Nothing is signed with an unannounced key.
- **No key, no seals.** With `LEDGER_SIGNING_KEY` unset the run logs `ledger_signing_key_missing` and seals nothing. Entries stay hash-linked and the verifier reports them as unsealed.
- **Anchors.** For each kind in `LEDGER_ANCHOR_KINDS` the sealer records a `pending` row in `ledger_anchors` with the block hash as the head. It does not send anything. Delivery, retries and the anchor-attempt ledger entries are L08. The default is none, so no pending rows pile up before delivery exists.
- **Two sealers.** The unique indexes on `(workspace_id, block_no)` and `(workspace_id, first_ws_seq)` decide. The loser drops its block and carries on.
- **Writer head cache.** `appendEntry` now remembers the heads it last wrote, per database handle, so an append no longer reads them again. This brought back the time the eval tests lost in L05. It is a hint: a unique-index clash or any failure drops it and the retry reads the real heads. A test appends through a second handle to prove the recovery.
- **Ed25519 in Workers.** Generate, PKCS8 import, sign, verify and a tampered-hash rejection were run inside `wrangler dev` (workerd) with the same `signing.ts`. All passed.

## D-101 Verify endpoint and proof bundle (L07)

- **All five Ledger endpoints are live.** The contract tagged `status`, `verify`, `entries`, `blocks` and `proof` as L07, so all five are implemented in `routes/ledger.ts` and removed from the contract-only list. `GET /ledger/verify` and `GET /cases/{id}/proof` are the two the task names.
- **Verify** (`ledger/range.ts`, `verifyRange`) checks, over an optional `from_ws_seq` and `to_ws_seq` or one `case_id`: each entry's hash and stored values, the workspace chain (gaps are `missing_entry`, a bad link is `workspace_chain_broken`, a date going back is `timestamp_backwards`), each case's chain including that it starts at 1 from the zero hash, every block touching the range (signature and key validity, link to the block before, Merkle root recomputed from the entries it covers), the key chain, and each stored anchor's head hash against its block. It reports the first break by workspace position. The contract's nine break reasons are kept: block-header and key-chain faults map to `signature_invalid`, a malformed block or a wrong entry count to `block_link_broken`, and the detail text says which.
- **Bounded.** One call checks at most 10,000 entries. `to_ws_seq` in the answer is how far it got, so a caller can continue from there. A scheduled full check (L08) pages through the same function.
- **Last verification.** `GET /ledger/status` reports the last whole-ledger verification. It is kept in KV under `ledger:last_verify:<workspace>` and written only by an unfiltered run, so a range or case check never stands in for a full one. Without KV the fields are null.
- **Proof bundle** (`ledger/proof.ts`) uses `buildProofBundle`. It holds hashes and metadata only: no input or output values, and no private key. A test searches the body for a secret value and for the key. The keys are read from the key records in the workspace chain. If they do not chain, they are still returned unvouched so the offline verifier can say why. An unsealed entry has no proof and is counted in `unsealed_entries`. A bundle cannot be built when a sealed block's entries are missing (409 `ledger_incomplete`).
- **Contract change.** `SigningKey` gains `previous_key_id`, `rotation_signature` and `encoding_version`, as D-097 said it would. `openapi.json` and the web client are regenerated. The web mock holds no `SigningKey` objects, so nothing there changes.
- **Agreement.** A test takes the bundle from the endpoint and runs `scripts/verify-ledger.mjs` on it: it passes a clean case, and when a hash is rewritten both the server check and the offline check fail.
- **Permissions.** Routes use a new `requireWorkspacePermission`, which reads the same role table as `GET /session`. R03 will replace both with the shared `checkAccess`. Support staff hold only `ledger.view_own_status`, so they get 403 on all five routes; their own-case status comes with the case views (X-track).

## D-102 Case list and case detail (K08)

- **Both endpoints are live** in `routes/cases.ts` and removed from the contract-only list. `GET /cases` filters by state, case type, due date and a search on the case id or external reference (`%` and `_` are matched literally). It returns the newest first, 25 to a page by default.
- **List rows** take outcome, confidence and disposition from the latest investigation of each case. `pending_action` is true when any action on the case has its last event in `awaiting_approval`.
- **Two views.** `GET /cases/{id}` returns the full view to anyone holding `cases.view_content` and the reduced support view otherwise. The support view has no intake, amount, reasoning or evidence, and the schema is strict so a new field cannot slip into it. Both routes need `cases.view_status`, through `requireWorkspacePermission` until R03 replaces it.
- **Evidence is checked again on every read.** Each cited step is looked up in the ledger and the quoted value is re-read from the stored result, so the screen shows `verified`, the problem if any, and the value found.
- **Gaps until X01 to X04.** No action rows are written yet, so `actions` is empty. When they exist, `kind` comes from the action key in the case's pinned definition and `shadow` is always false, because nothing records it per action. The agent's decision has no free flag list, only `fraud_suspected` and `risk_level`, so `flags` is derived from those two: `fraud_suspected`, and `risk_medium` or `risk_high`. Nothing the agent said is lost.

## D-103 Retry a case (K05)

- `POST /cases/{id}/retry` needs `cases.escalate` and answers 202 with the case view. Only a `failed` case can be retried. A case already `queued` or `investigating` is returned as it is, so a double click starts nothing twice. Any other state is 409.
- The case goes back to `queued` and is sent to the same queue as a new case, which starts the next attempt on the version the case was created on. If the queue refuses the message the case goes back to `failed`, so it is never left queued with no job.
- The retry is not yet written to the ledger as an analyst action. That comes with the case actions in X04.

## D-110 Safety settings and proposals (R07)

- **Kill switch is a column.** `workspaces.kill_switch` is added in migration 0007 because the settings contract already lists it. Shadow mode, kill switch and the two caps change at once through `PATCH /settings/safety`.
- **Proposals live in `safety_proposals`.** Rows are updated when confirmed or withdrawn; they are not an audit table, the ledger entries are. Only enabling auto-resolve or auto-execution needs a second admin, and only when the workspace has more than one active admin. In every other case the proposal is applied at once and returned.
- **Admins are identified by email.** `proposed_by` is the proposer's email and the confirmer must have a different one. At most one pending proposal exists per switch. A change to the value a switch already has is a 409.
- **Ledger.** Every applied change, proposal and withdrawal appends a `config_change` entry holding the actor and the before and after values.

## D-111 Webhook endpoints (I03)

- **Secret.** The signing secret is `whsec_` plus 32 random bytes, sealed per workspace with the same helper as intake endpoints, and returned only by the create call.
- **Deliveries.** `webhook_deliveries` is added in migration 0007 and is written by the delivery sender, not by these routes. Rows may be updated as attempts are made. `last_delivery_at` and `last_delivery_ok` on an endpoint come from its newest delivery row. Deleting an endpoint deletes its deliveries first.
- **Ledger.** Create, update and delete append `config_change` entries. They never contain the secret.

## D-112 Model profile and break glass (K05, R06)

- **Model profile.** `PUT /settings/model-profile` accepts only a profile named in `AI_PROFILES` (404 otherwise), writes the existing `ai.active_profile` config key and appends a `config_change` entry.
- **Break glass.** A grant starts when it is created and has no second confirmer, so `confirmed_by` stays null and the status is never `pending` for now. Every case must exist in the workspace. The operator email is stored lower case. `reads` counts `break_glass_read` entries. It was 0 when this was written, before the operator read path recorded them; it records them now. Grant and revoke append `break_glass_grant` entries.

## D-120 Platform and workspace guards (R01)

- **Two guards by route group.** `middleware/planes.ts` holds `platformGuard`, applied with `use('/platform/*')` at the top of the platform router, and `workspaceGuard`, applied globally and skipping `/api/v1/platform`. A workspace session on a platform route gets 403 `wrong_plane`, and a platform session on any workspace route gets the same. Per-route permissions use `requirePlatformPermission`, which reads the shared `checkAccess` and role table.
- **Operators.** A platform identity is an email in the `PLATFORM_OPERATORS` env var (comma separated) or an active row in `platform_operators` (migration 0008). Operators never have a `staff` row and never get a workspace scope: `attachScope` skips them.
- **Unguarded-route test.** `routes/platform.test.ts` walks `app.routes`, and fails for any `/api/v1/platform/*` route not covered by a guard registered before it. A future platform route must live in `platformRoutes` (or any router that applies the guard).
- **Migration number.** `0008_platform.sql` adds `platform_operators` and `tenant_invites`. 0007 belongs to another branch, so the journal index jumps from 6 to 8 here. Renumber if that branch lands with a different shape.

## D-121 Platform sign-in and MFA (R02)

- **Dev mode.** A platform request needs the header `x-platform-mfa: 000000` next to `x-dev-user`. This fixed code is a stand-in for a real second factor, which is out of scope. Without it the answer is 401 `mfa_required`.
- **Access mode.** MFA is taken from the identity provider behind Cloudflare Access. It counts as satisfied only when `PLATFORM_MFA_ENFORCED_BY_ACCESS=true`, which the deployer sets after requiring MFA in the Access policy. Otherwise platform requests get 401 `mfa_required`.
- **Session.** Platform sessions are stateless like workspace ones and last 15 minutes from each request (`expires_at` in `GET /platform/session`, a new route). Workspace admins are not given an MFA gate here: the R02 line about `admin` is left for the workspace session work.

## D-122 Aggregate counters and bucketing (R04)

- **Writes at event time.** `services/platformCounters.ts` upserts into `platform_counters` with `(workspace, metric, period)` keys. Day periods are `YYYY-MM-DD`; hourly error counts use `YYYY-MM-DDTHH`; gauges (tool health by colour, queue depth) use period `now` and are set, not added. Hooks: `createCase` (cases opened), `investigateCase` (investigations, tokens, a latency bucket) and `failExhaustedCase` (queue errors), and `recordToolCall` refreshes the tool health gauges. A counter failure is logged and never fails the caller.
- **Latency percentiles** come from bucket counters (250ms, 1s, 5s, 20s, 60s, over). A percentile is reported as the upper bound of its bucket.
- **Not yet fed.** `actions_sent` and `cost_minor` have counter names but no writer: the executor is another engineer's file, and no cost source exists. They read as 0 (bucketed) and null.
- **Small numbers.** Per-tenant usage counts under 5 return `{ value: null, below_threshold: true }`. In `/platform/metrics`, whose schema has plain integers, a daily or total count under 5 is reported as 0.
- **Platform code reads no tenant content.** Platform routes and services import only `repos/platform` and `repos/staff` and never `db/schema`. A test checks that. `repos/platform.ts` counts staff rows per workspace for `member_count`; those are named `...AcrossWorkspaces` and sit on the allow-list in `db/scope.test.ts` because each one deliberately aggregates across workspaces.
- **Workspace metrics.** `GET /metrics/workspace` reads the signed-in workspace's own cases, investigations and tool health through scoped repos (`repos/workspaceMetrics.ts`).

## D-123 Tenant onboarding and suspension (R05)

- **Create.** `POST /platform/tenants` inserts the workspace, an admin `staff` row with status `invited` and a `tenant_invites` row in one batch. A random 32-byte invite token is made and only its SHA-256 is stored. The token is not returned or logged, so the operator never sees a credential. Delivery of the invite is not built: the invited admin signs in with their own identity (Access email or dev staff ID), which activates the row as for any invited user.
- **Suspend and restore.** The status change commits first, then a `suspension` entry (action, reason, operator email) is appended to the tenant's own chain with `appendEntry`. As with analyst actions, a crash between the two leaves no entry.
- **What suspension blocks.** `assertWorkspaceActive` runs when a staff member resolves at sign-in, when an API key authenticates, in `createCase` and at the start of `investigateCase`. A queued investigation for a suspended workspace fails and is retried by the queue, so cases opened just before suspension need a manual retry after restore. Analyst actions are blocked because every action request needs a signed-in staff member.

## D-104 Actions: binding, safety, state machine and delivery (X01 to X03, X05)

- **Binding** (`actions/binding.ts`). Params come only from `case.*`, `tool.<name>.<path>`, constants and `action.id`. Anything else, including `decision.*`, is refused both by the definition schema and at bind time. A test reads every non-test file in `actions/` and fails if one binds from the decision.
- **State machine** (`actions/transitions.ts`). The state of an action is its last `action_events` row. There is no state column and no update. Each transition appends one event and one `action_transition` ledger entry carrying the payload hash, and the event stores that entry id. A clash on the event sequence is a 409, so a double submission cannot land twice.
- **Safety** (`actions/safety.ts`). A suspended workspace blocks; shadow mode writes the payload and sends nothing; otherwise an action runs on its own only when auto-execute is on, policy said `auto_resolve`, evidence is valid, no required tool is red, the action does not ask for approval, and the amount is under the action cap and the workspace daily count and amount caps. Anything else waits for approval. Rules cannot relax these checks, because the policy result is only one input.
- **Executor** (`actions/executor.ts`). `investigateCase` proposes actions for the decided outcome after the policy check. One action per case and key; asking again creates nothing. Internal actions (`escalate`, `reject`, `close`) run at once when approved. The case becomes `resolved` only when every action is confirmed (or shadow, with at least one confirmed). Otherwise it waits in `awaiting_review`.
- **Delivery.** An approved external action is posted to the workspace webhook named in its definition, signed with the endpoint secret (`x-trails-signature`), with the action id as the idempotency key. A failure goes `failed`, `retrying`, up to three attempts, then `failed_final`. Retries run inline, not through a queue, to keep the demo path simple; the same event id on every attempt lets the receiver drop repeats. If the definition names a `confirm_with` tool, the action closes only after that read returns the expected value. Until then it stays `sent` and the case stays open. `confirmAction` re-checks it.
- **Packs.** `failed-withdrawal` and `payment-not-credited` now define a reversal or refund action that needs approval and posts to a webhook named `core_banking`.
- **Migration 0009** rebuilds `action_events`. Migration 0002 renamed the old bank `ledger_entries` table, and SQLite carried the `action_events.ledger_entry_id` foreign key across to the renamed table, so no event could be written.

## D-105 Approval queue and case decisions (X04, R03)

- **Live endpoints.** `GET /approvals`, `GET /actions/{id}`, approve and reject for actions, and override, escalate, notes and reveal for cases. They sit in `routes/caseDecisions.ts` and are removed from the contract-only list.
- **Approve and reject** call the executor. Approving an action that is not waiting is a 409, so a second click sends nothing. Reject needs a reason of at least ten characters. Both need `actions.decide`.
- **Override** replaces the outcome on the latest investigation, withdraws any action still waiting, and proposes the actions of the new outcome. Those always wait for approval, because a person chose the outcome. It writes an `analyst_action` ledger entry with the old outcome, the new one and the reason.
- **Escalate.** Staff with `cases.escalate` close the case as `escalated` and withdraw waiting actions. Support only records a request in the ledger and the case stays where it is.
- **Notes** are `analyst_action` ledger entries. There is no notes table, so the note is kept in the tamper-evident record and is not listed on the case yet.
- **Reveal** reads one field of the case intake, needs `values.reveal` and a reason, and writes an `access` ledger entry. Tool outputs are stored masked and cannot be revealed.
- **Admin.** The session role table gives `admin` the permission `actions.decide`, so admins can approve. The task asks for this to be off by default; it changes when R03 replaces the role table.
- **Demo bank.** It now accepts `POST /v1/actions` (202), and the in-process fetch passes request bodies, so the demo workspace can use `https://demo-bank.example/v1/actions` as a `core_banking` webhook.

## D-106 Outbound events and webhook anchors (I03, L08)

- **Events** (`services/webhookEvents.ts`). `case.decided`, `case.escalated`, `case.resolved` and `action.proposed`, `action.approved`, `action.sent` go to every active endpoint subscribed to them. The body is `{id, type, data}`, signed with the endpoint secret in `x-trails-signature`, with the event id also sent as `idempotency-key`, so delivery is at least once and the receiver can drop repeats. Each delivery is a `webhook_deliveries` row with its attempts and last status. A failing receiver gets three attempts in a row, then the row is marked failed. A failure never fails the case or the action.
- **Retries run inline**, not through a queue, to keep the demo path short. A queue consumer is the production follow-up.
- **Anchors** (`ledger/anchors.ts`). The sealer already records a pending `webhook` anchor per block. `sendWebhookAnchors` sends each one as a `ledger.sealed` event carrying the block hash and Merkle root, then records a new anchor row (`confirmed` or `failed`, attempt plus one, the event id as reference) and an `anchor_attempt` ledger entry. Anchor rows are only ever inserted. The minute cron runs it after sealing.
- **Comparison.** `compareWithAnchors` checks every confirmed block hash against what an outside source holds. A test rewrites a block and its local anchor row together and the comparison still fails, because the endpoint kept the original hash. The source is passed in: the real one is the receiver's own record, which the tamper demo reads from the test endpoint.
- **Not done.** The optional write-once storage and public timestamp anchors, and a scheduled alert. Nothing is wired to page anyone yet.

## D-107 Break-glass read (R06)

- `GET /platform/break-glass/{grant_id}/cases/{case_id}` is the only route that gives an operator tenant data. It needs the platform plane and `platform.tenants.manage`. The logic sits in `services/breakGlassAccess.ts`, outside the files the platform grep test covers, so the platform handlers stay free of case tables.
- A read is allowed when the grant names this operator, has not been revoked, is inside its window, and lists the case. A wrong operator or an unlisted case is a 404, so the answer does not confirm that a case exists. A revoked or expired grant is a 409.
- The response is the case state and its intake, nothing else. Every read appends a `break_glass_read` entry to the tenant's ledger on that case, with the grant id and the operator.
- The grant lookup by id crosses workspaces, because an operator has no workspace. It is named `getBreakGlassGrantAcrossWorkspaces` and is on the allow-list in `db/scope.test.ts`.

## D-108 Authoring helpers (K13)

- `POST /tools/import-curl` reads a cURL command and a connection name, and returns a draft tool. Only `GET` is accepted, because tools only read. Headers are dropped with a warning, since credentials come from the connection. The URL must be on the connection host and under its base path.
- Sample values the caller supplies are found in the path and the query. A path segment that equals one becomes `{name}` and an input; a query value that equals one becomes an input binding; every other query value stays a constant. Inputs are typed from the sample, and a text input gets a safe pattern, so the draft passes the same schema as a hand-made tool.
- The draft makes one real call through the gateway with the sample input, so the egress rules, the timeout and the size limit apply. The response becomes the example, and up to forty fields (four levels deep) become the response mapping, with a kind guessed from the name and type. Masks are suggested by name: email, phone, account or card number, and person name, and are applied to the draft only.
- `POST /tools/{id}/test` runs a published tool once with the given input and returns the masked result, the latency and any shape drift. It uses the tool's own rate limit and answers 429 when that is reached.
- Both need `settings.edit` until the role table is replaced by R03.

## D-109 Trails has no demo, clients are external

- The in-app demo is gone: the `/demo` routes, the demo drawer, the evaluation CLI (`pnpm eval`) and the seed scripts (`db:seed`, `db:seed:sql`). `db:reset:local` now clears the local database and migrates it, and adds no data. The platform operator comes from `PLATFORM_OPERATORS`.
- Local development needs plain http to localhost. `ALLOW_LOCAL_EGRESS=true` with `AUTH_MODE=dev` lets the egress check pass `localhost` and `127.0.0.1` on any port over http. Without both, every rule stays as it was. The connection and webhook URL schemas accept `http://localhost` and `http://127.0.0.1` so that they can be created; the egress check is what decides at call time. Webhook delivery now runs the egress check too.
- `POST /tools/{id}/test` takes an optional `sample_case`, so a tool whose inputs come from the case can be tested without a case.
- The legacy dispute pipeline (`agent/disputeFlow.ts`, `demoBank/`, `seed/`) remains only as a test fixture for its own tests and for the pack tests. Nothing in a running Worker reaches it.

## D-110 Password sign-in for the platform admin

- `POST /auth/login` takes an email and password. The platform admin named by `ADMIN_EMAIL` and `ADMIN_PASSWORD` is seeded into `platform_operators` on the first sign-in, with a PBKDF2-SHA256 hash (100000 iterations, the most Workers allows). Later changes to `ADMIN_PASSWORD` do not overwrite it.
- A successful login sets an HttpOnly, SameSite=Lax cookie signed with `SESSION_SECRET` (HMAC-SHA256, 12 hours). The cookie wins over the dev header and Access, and counts as the second factor, since the password is the factor.
- Wrong email and wrong password give the same 401, and a dummy hash is checked for unknown emails so the timing matches.
- The cookie only ever names a platform operator, so it opens `/platform` and the session, never a tenant's cases.

## D-111 Password sign-in for tenant staff

- `POST /auth/login` now looks up platform operators first, then staff, by email. Staff passwords are PBKDF2 hashes in `staff.password_hash`. The cookie names an email only; the middleware resolves it to a platform operator on `/platform` routes and to a staff member everywhere else, so one plane can never use the other's routes.
- Creating a tenant (`POST /platform/tenants`) and inviting staff (`POST /team`) each generate a one-time password, return it once in the response, and store only the hash. The console shows it in a dialog. There is no way to read it again.
- Passwords are 10 characters or more. `POST /auth/password` changes your own (platform operators too) and records `password_changed` in the access log.
- A one-time password sets `must_change_password`. While it is set, a password session gets 403 `password_change_required` on everything except `GET /session` and `POST /auth/password`, and the dashboard sends the person to `/change-password`. The flag is not applied to the dev header, which has no password.
- Resets: an admin resets a teammate with `POST /team/{id}/password-reset` (not themselves), and the platform operator resets a workspace admin with `POST /platform/tenants/{id}/admin-password-reset`. Both issue a new one-time password and log `password_reset`.
- The session cookie carries a fingerprint of the password hash. Every request compares it with the account's current hash, so a reset or a change ends every other session at once (401 `session_ended`). Changing your own password re-issues your cookie so you stay signed in. Suspending someone also ends their session, because the account is checked on every request.

## D-112 Second factor and short platform sessions for password sign-in (R02)

- Platform operators and workspace admins who sign in with a password also need a 6-digit authenticator code (TOTP, RFC 6238, SHA-1, 30 seconds, one step either side). Analysts and support staff do not.
- It is on by default except when `AUTH_MODE=dev`; `REQUIRE_MFA=true|false` overrides. The header and Access paths keep their own MFA checks from R01 and R02's first half.
- The first sign-in shows the setup key once (`POST /auth/mfa/setup`) and the code confirms it (`POST /auth/mfa/verify`). The key is sealed with the platform key scope of `SECRETS_MASTER_KEY` and stored in `mfa_factors`. The setup page first showed only the key, to avoid a new dependency, and a QR code was added later (D-116).
- The session cookie carries an `m` flag. Until the code is confirmed, every route except `GET /session` and the two MFA routes answers 401 `mfa_required`, and `/platform` answers the same through the platform guard.
- A code can be used once: the last accepted step is stored and a code from that step or earlier is refused. Five wrong codes lock the check for 15 minutes (a KV counter).
- A platform operator's password session lasts 15 minutes, the platform session length. Workspace sessions stay at 12 hours.
- Recovery codes and resets were added afterwards, see D-115.

## D-113 No sample-data mode in the dashboard (W10)

- `VITE_MOCK` is removed. The dashboard always talks to the API. The mock handlers and seed remain under `app/mocks` as fixtures for tests only, and `contract.test.ts` keeps them matching the generated client.

## D-114 Product documentation on Mintlify

- The customer-facing documentation lives in `apps/docs` as Mintlify MDX and a `docs.json`. It is a hosted service, so it adds no package to the repo; `pnpm docs:dev` runs the `mint` CLI through `pnpm dlx`.
- The API reference is generated from `apps/api/openapi.json`, copied in by `pnpm docs:sync`. The in-app playground is off, since a workspace is not at a fixed public URL.
- The internal documents in `docs/` stay as they are and are not published.

## D-115 MFA recovery codes and second-factor reset

- Ten single-use recovery codes (`XXXXX-XXXXX`, an alphabet without look-alike characters) are made when the first authenticator code is confirmed and shown once. `POST /auth/mfa/verify` now answers 200 with `{recovery_codes, recovery_remaining}` instead of 204; `recovery_codes` is set only on first enrolment. A code in that format is accepted in place of the six digits, ignoring case and the dash.
- Codes are stored as SHA-256 hashes with the account email in the input, in `mfa_factors.recovery_hashes`. A slow hash is not needed because each code carries about 50 bits of entropy and the same five-failure lockout covers recovery attempts. Use is a conditional update, so a code works once even under concurrent requests. Staff recovery use writes an `mfa_recovery_used` access event; platform operators have no workspace, so no audit row exists for them.
- `POST /auth/mfa/recovery-codes` replaces all codes. It needs a session that has passed MFA, and the old codes stop working.
- A workspace admin with `team.manage` can reset another member's second factor (`POST /team/{id}/mfa-reset`, reason required, never their own). A platform operator can reset a tenant admin's (`POST /platform/tenants/{id}/admin-mfa-reset`). A reset deletes the factor and records `mfa_reset` with the reason.
- A reset sets `staff.mfa_reset_at`, which is added to the session fingerprint, so every session the person holds ends as `session_ended` and they must enrol again on the next sign-in.
- An operator resetting their own second factor stays a host-level step (delete their `mfa_factors` row), so no one inside the product can lift the platform plane's second factor.

## D-116 QR code for authenticator setup

- The second-factor setup page shows a QR code of the `otpauth_url` the API already returns, with the manual key kept underneath for people who cannot scan.
- New dependency `qrcode-generator` (MIT, no dependencies, ships its own types) in `apps/web`, used only to compute modules; the code is drawn as an SVG path so no canvas or image is created and nothing leaves the browser.
- The QR uses fixed `--qr-bg` and `--qr-fg` tokens in both themes, because scanners need dark modules on a light background even in dark mode.

## D-117 Legacy dispute write routes removed

- `POST /disputes`, `POST /disputes/{id}/approve|override|escalate|retry` and `PATCH /disputes/{id}/message` are gone. They sat behind the old `cases.act` table, which let admins decide cases, and they skipped the kill switch. The web app never called them; it uses `/cases` and `/actions`.
- The legacy read routes (`GET /disputes…`) stay for stored dispute records and now need `cases.view_content`, so staff who may only see status get 403 as they do on `/cases/{id}`.
- Pack import no longer creates a connection on its own. The pack dialog must name an existing connection; the service keeps a `provisionDemoConnection` switch for tests and the dispute flow only.

## D-118 Intake routing and mapping transforms

- An intake endpoint keeps one default `case_type` and may carry up to ten `routes` (`path`, `equals`, `case_type`, optional `mapping`). The first route whose payload value equals the given string picks the case type; the dialog creates routes that reuse the endpoint's mapping, and the API allows a mapping per route. Routes are stored as JSON in `intake_endpoints.routes_json` (migration 0017).
- A mapping entry may name a `transform` (`trim`, `lowercase`, `uppercase`, `number`) and a `join` (a second path plus a separator). Transforms run on the value read from the payload before the default and the intake validation, so the preview shows their effect. Anything richer, such as expressions, stays out so the mapping cannot run code.
- The mapping limit went from 40 to 80 entries.

## D-124 Shaped tool output is read by its documented path everywhere

- The gateway stores a shaped tool response as a flat map keyed by the documented field path (`data.status`), which is what masks, drift checks and the model's view are built on. The rule evaluator already read tool facts by that flat key first, but `confirm_with` in the action executor and `tool.<name>.<path>` sources in action parameter binding walked the output as nested JSON, so no dotted path could ever match: external actions were never confirmed and tool-sourced params always failed to bind. Both now try the flat key first and fall back to the nested walk, matching `resolveFact`.
- When every action for an outcome fails to bind, `investigateCase` used to return without touching the case, which left it in `investigating`. It now moves such a case to `awaiting_review` so a person sees it.
- Found while wiring the Cleva mock (separate repo `cleva-mock`), whose packs use `confirm_with` on every external action and bind params from tool outputs.

## D-125 Currency per case type

- A case type's intake carries a `currency` (`NGN`, `USD`, `GBP` or `EUR`, default `NGN`) that applies to the field named by `amount_field`. The case row copies it at creation (`cases.currency`, migration 0018), so a case keeps its currency even if the type is republished. Amounts stay integers in the currency's minor unit; `@trails/shared` adds `CURRENCIES`, `MINOR_UNIT_NAMES` and `formatMoney`, and `formatNaira` is now `formatMoney(…, 'NGN')`.
- `currency` is returned beside every `amount_minor` a case owns: the case list item, the case detail, the overview queue item and each action (an action's `amount_minor` is in its case's currency). The system prompt states the case type's currency and minor unit, and intake money values render as `$25.00 (2500 cents)` rather than always naira.
- The workspace keeps naira as its base currency and every cap stays in kobo: `policy.value_cap_minor`, an action's `max_amount_minor` and the workspace daily amount cap. A new config key `policy.fx_rates` holds kobo per one major unit of each foreign currency (`{"USD":150000}` is ₦1,500 to the dollar; `NGN` is not a valid key). A foreign amount is converted as `round(amount_minor * rate / 100)` before any cap comparison: the policy rules get a `case.amount_base_minor` fact and the `above_value_cap` rule compares that, and the action executor converts both the proposed amount and the day's approved total with the same rates.
- A foreign case with no configured rate cannot auto-resolve: a `fx_rate_missing` guardrail forces `needs_review` with the new policy reason `fx_rate_missing`, and an action it proposes is held for approval with the same reason. The daily total skips an approved amount whose rate is missing, since the action that produced it was already held for a person.
- Aggregates stay in naira and say so: the overview's value in review counts only `NGN` cases and is labelled as naira. Rates are edited under Settings, Policy, one row per foreign currency in naira per unit, saved through `PUT /config`.

## D-126 Live updates over one WebSocket per tab (supersedes D-003)

- The dashboard no longer relies on polling alone. Each browser tab opens one WebSocket to `GET /api/v1/live` and multiplexes channels over it: `cases` (any case created or changed in the workspace), `case:<id>` (everything on one case, including each ledger step) and `workspace` (other writes, tagged with the resource such as `tools` or `config`). The shell subscribes to `cases` and `workspace`; the case page adds `case:<id>` while it is open.
- Messages are notices, not data: `{"type":"notice","notices":[{"channel":"case:cas_…"}]}`. The client turns a notice into a TanStack Query invalidation and refetches through the existing REST endpoints, so permissions, response shapes and the generated client are unchanged. Notices arriving within 150 ms are refetched once.
- The fan-out lives in a Durable Object, `LiveHub`, one per workspace (`LIVE` binding, SQLite-backed class, migration tag `v1`). It uses the WebSocket hibernation API with an automatic `ping`/`pong` response, so idle tabs do not keep it in memory. Subscriptions are stored in each socket's attachment, capped at 32 channels and validated against a fixed channel pattern.
- Publishing happens at three choke points: `insertCase` and `updateCase` in the case repository, `appendEntry` in the ledger writer for entries that belong to a case, and one middleware that publishes after any successful non-GET request. The publisher is configured per invocation from `env` like local egress, is a no-op when the binding is absent (unit tests), and never fails the write it follows.
- The upgrade goes through the normal auth middleware and the workspace comes from the session, so a socket only ever joins its own workspace's hub. Outside `AUTH_MODE=dev` the `Origin` header must match the request host. A notice carries a case id and nothing else. In dev, a socket cannot send the `x-dev-user` header, so without a session cookie it joins as the default dev user.
- Polling stays as a fallback. While the socket is connected the overview, metrics and approvals queries poll every 60 s instead of 8 to 15 s; if it drops they return to the old intervals, and on reconnect every subscribed channel is refetched once. The client reconnects with jittered backoff up to 30 s, pings every 25 s and closes the socket 5 s after the last subscription is released.
- No new dependencies. The Vite dev proxy now forwards WebSocket upgrades (`ws: true`).

## D-127 Self-hosted is the default shape for regulated tenants (supersedes D-007 for them)

- **Decision.** trails has two deployment shapes built from the same code. **Hosted:** the application on Cloudflare Workers, D1, KV, R2 and Queues, operated by us, multi-tenant. **Self-hosted:** the whole system, model included, runs as containers inside the tenant's own network, operated by the tenant. Self-hosted is the default offer for any regulated tenant (banks, licensed fintechs, payment providers). Hosted remains a valid product for unregulated or smaller tenants and stays the shape we run for development and demos online.
- **Sealed agent.** In the self-hosted shape the model host has no route outside the tenant network, and only the gateway reaches tenant systems: read-only, through the connection allow-list. This is law 17 in `docs/TRAILS.md`.
- **Why.** The 2026-11-13 feedback call with Cleva raised two objections a regulated buyer will always raise: a vendor that can reach customer data, and model calls that cross a border. D-007 answered only the second, and only partly: the model ran in-house but case data still lived on Cloudflare. Running everything in the tenant's network answers both with one sentence a security reviewer can test.
- **What it costs.** A runtime we must support outside Cloudflare. The pilot runtime is `workerd` and Miniflare in a container (G06 in `docs/GRAND.md`), single node, with SQLite files on a mounted volume; it is not the production build. Scheduled work, backups, upgrades, keys and staff sign-in become things we ship and document instead of things Cloudflare provides (G07, G09, G10, G11). Operational ownership moves to the tenant: they run it, we support it under a break-glass grant. We also lose visibility: we cannot meter usage we cannot see, which the licence design must handle without phoning home (G33).
- **What stays.** The code, the laws, the ledger and the hosted shape. Every Cloudflare binding keeps working because the pilot runtime is the same `workerd` the hosted shape uses. A production self-hosted build on a managed database is planned, not built.
- **Alternatives considered.** (1) Keep D-007, model in-house and data on Cloudflare: fails the vendor-access objection. (2) Port the API to Node with storage and queue adapters now: the right end state for scale, but weeks of work and a second code path to test before the pitch. (3) Single-tenant Cloudflare account per bank: still a vendor-run cloud outside the tenant's network.
- **Status.** Decided. Runtime work tracked as G05 to G11 in `docs/GRAND.md`. Until G06 and G08 ship, the self-hosted shape is planned, and the docs and pitch say so.

## D-128 First-market scope: disputes where the operator holds the evidence

- **Decision.** The first market is disputes the operator can investigate from records it already holds: transfers on its own ledger, cards it issues, and on-chain deposits and withdrawals to and from its own addresses (read from a node or indexer the operator runs). Expansion order after that: payment processors with APIs, then other banks.
- **Outside parties.** A dispute that needs an answer from another bank or provider is not dropped. It becomes a tracked step for a person: trails drafts the inquiry from bound case fields, sets a follow-up deadline and records the answer as a structured fact a rule can read (G19). A person makes the call.
- **Why.** Investigations are only as good as the evidence the tools can read. Cleva confirmed it will share no non-public information, and no bank will hand a young vendor access to its systems for a pilot. Claiming disputes that need another bank's records would be a claim we cannot demonstrate. The narrower scope is the one we can prove end to end, with the self-hosted shape (D-127), on the demo environment.
- **Law 16 still holds.** The scope is a go-to-market order, not a kernel change. It decides which packs we build and sell first; packs are configuration, so law 16 does not apply to them. A kernel feature still needs three of the six use cases. Of those six, Grey (inbound payments and compliance holds on its own accounts), Rise (withdrawals from its own ledger), Moniepoint (agent wallets it debits itself) and Interswitch (card records it holds as the switch) all have disputes in the first-market slice. The tracked inquiry for outside parties is needed by Mono, Grey, Interswitch and Moniepoint, so it qualifies for the kernel.
- **What it costs.** A smaller first market, and a pitch question we must answer well ("so you only do the easy part?"). The answer is the inquiry step, and the expansion order.
- **Alternatives considered.** (1) Keep "all payment disputes": cannot be demonstrated without data we will never get. (2) On-chain only: too narrow for most fintechs, and it reads as overfitting to one company.

## D-129 Adverse outcomes always need a person

- Each case type outcome has an `adverse` flag: true when the outcome goes against the customer (a rejection, a decline, "no action", a contested chargeback). A code guardrail, `adverse_outcome`, forces `needs_review` with the policy reason `adverse_requires_human` for any adverse outcome, before and regardless of the rules, and even when the outcome is marked `auto_eligible`. It runs in the one place dispositions are decided (`rules/decide.ts`), which both live investigations and the rule simulator call.
- **Unset counts as adverse.** The schema defaults the flag to `true`, and `outcomeGuardrailFlags` treats an outcome it can't find as adverse and not auto-eligible. The safe choice is the default: a case type written before this change, or imported without the flag, cannot auto-resolve anything until someone marks its favourable outcomes `adverse: false`. Local databases seeded before this change need `pnpm db:reset:local` and a reseed for the demo reversals to auto-resolve again.
- **Escalations and waits are not adverse.** `manual_review` and `escalate_*` hand the case to a person rather than decide against the customer, and `wait_for_settlement` says the money is in flight without denying anything, so they are marked `adverse: false`. None of them is auto-eligible, so they still go to review, with their existing reasons.
- **Who the customer is.** For the chargeback-response pack the business responds to a cardholder's chargeback, and the data subject is the cardholder. Accepting the chargeback favours the cardholder (not adverse); contesting it is adverse.
- Why: an automated decision with a significant effect on a person needs human review under data protection law (G04 will cite the provisions), and "trails never rejects a customer on its own" is a claim we make on stage (G12 in `docs/GRAND.md`). A flag that rules can't override makes the claim true in code rather than in configuration. Defining it by an explicit flag, not by outcome names, works for any case type.

## D-130 Compliance holds are never revealed to the customer

- **Trigger.** A case type may set `sensitive_when`, a rule expression over the same facts as the rules. When it matches after the investigation, a new guardrail `sensitive_hold` forces `needs_review` with the policy reason `compliance_review`, and the case is stored with `sensitive = true` and `queue = 'compliance'` (migration 0019). The flag is set once and never cleared by the agent. A tool fact that is missing does not match, so a case type should list the hold tool as required.
- **Who sees what.** A new permission, `cases.view_sensitive`, is granted to the admin role only. Without it, a sensitive case looks like a case under review: `GET /cases/{id}` returns the support shape with no outcome and a fixed neutral message ("We're reviewing your request. We'll update you as soon as the review is complete."); the case list, overview and insights drop its outcome, confidence, disposition, queue and pending action; the trace, proof, action detail, approve, reject, override and reveal routes answer 404; approvals leave its actions out; and `?queue=compliance` returns nothing. The model's summary and drafted message are never shown to those users.
- **Outbound webhooks.** `emitEvent` replaces the data of every event about a sensitive case with `{ "status": "under_review" }`, whatever the caller passed. One choke point covers `case.decided`, `case.escalated`, `case.resolved` and action events, including ones added later.
- **Owner.** The compliance queue is owned by holders of `cases.view_sensitive`. A dedicated compliance role and assignment are later work; until then the queue belongs to admins.
- **Why.** Telling a customer that funds are held for an anti-money-laundering review can be an offence (tipping off), and the person most likely to say it is a support agent reading a screen or pasting a drafted reply (G13 in `docs/GRAND.md`). Hiding it per screen would miss the next screen; gating it at the response shape and the event emitter covers every surface the API serves.
- **Not covered.** Workspace-wide ledger and audit listings show entries for sensitive cases to roles with ledger or audit access (admin and analyst). They hold hashes, kinds and analyst actions, not the drafted message, but an analyst could see that a case exists in the ledger. Staff with database access can read everything, as in the threat model.

## D-131 Model text is inert, and injection is tested every build

- **Rendering.** Every string the model writes (the decision summary, the drafted customer message, evidence claims, trace step summaries) goes through `inertText` in `apps/web/app/lib/model-text.ts` before it is shown, copied or loaded into the message editor. It replaces anything that looks like a link (a scheme such as `https://` or `javascript://`, `www.`, `mailto:`, or a bare domain on a common top-level domain, with or without a path) with "[link removed]". React already escapes HTML, and the web app has no markdown renderer, so model text can never become an element. A component test renders a hostile message with an anchor, an image, a script, a markdown link and bare URLs through the support view and the message editor in both modes.
- **Edited messages too.** The editor strips links from whatever message it is given, including one an analyst saved. A customer-facing reply should not carry links that trails cannot vouch for; a business that needs one adds it in its own helpdesk.
- **Injection suite.** `apps/api/src/agent/injection.test.ts` runs 11 fixtures across five vectors (customer note, merchant name, counterparty name, a tool response field, a transfer memo) through the real queue consumer, agent loop, gateway, evidence check and rules, with a scripted model that obeys each injection: it invents evidence, overrides a bound input, calls a tool it was never given, passes a URL, asks for an adverse outcome and full confidence. Every fixture asserts that the injected text reached the model only inside `<untrusted>` (or never, where masking or shaping removes it), that every outbound request was a GET naming only this case's customer and transaction, that the disposition is what the rules and guardrails dictate, and that any proposed action carries only parameters bound from the case. The setups live in `agent/injectionFixtures.ts` so the real-model runner uses the same ones.
- **Real model.** `pnpm --filter api injection:run` runs the same setups against the profile named by `INJECTION_PROFILE` (default `onprem`), `INJECTION_RUNS` times each (default 3), and writes `docs/research/INJECTION-RUN.md`. It refuses to write a report when no run reached a decision, so an unreachable model can't produce an empty report that looks like a pass.
- **What it doesn't prove.** A model can still be talked into a wrong but well-evidenced proposal. The suite shows that such a proposal can't leave the case's scope, can't act, and is held to the rules and guardrails; it does not measure how often a given model is fooled. That is what the real-model report is for.

## D-132 On-chain deposit and withdrawal packs

- **What ships.** Two packs in `apps/api/src/packs/onchain.ts`, the first-market scope of D-128. `onchain-deposit` tells apart a confirmed transfer the operator never booked (credit, after approval), unfinished confirmations, a deposit credited late, an unsupported token or network, a transfer to one of the customer's retired addresses (a person recovers it), a transfer to someone else's address, a hash that is not on the chain, and a screening hold. `onchain-withdrawal` proves delivery with the chain record, waits on confirmations, refunds a withdrawal that failed or was dropped from the chain, recognises one already refunded, flags one stuck before broadcast, and handles a screening hold.
- **Safety in the rules, not the prompt.** Crediting an unfinalized transfer, crediting a deposit already credited, refunding a withdrawal the operator does not record as failed or broadcast, and refunding one already refunded all go to a person by rule, whatever the model proposes. Denials (another customer's address, an unsupported asset, not on chain, delivered on chain, screening holds) are adverse (D-129). A compliance-class hold marks the case sensitive (D-130). Credits and refunds are external actions that need approval and are confirmed by reading the operator's record back.
- **One connection.** A pack carries one connection, so chain data is read through the operator's own API at `/chain/{network}/tx/{hash}`, the way an operator usually exposes its node or indexer internally. No tool reaches a public explorer or RPC. The connection key is `operator-api`; importing the pack needs it mapped to the tenant's connection, because there is no demo default.
- **The withdrawal chain lookup takes the hash from the model.** Bound inputs come only from the case, and the customer gives a withdrawal id, not a hash. So `get_chain_tx` in the withdrawal pack takes `network` (an enum) and `tx_hash` (a pattern) from the model. It can only read a public chain record, and the rules compare it against the operator's withdrawal record.
- **Not covered: memos and tags.** The supported pairs (USDT on TRON and Ethereum, USDC on Solana) don't use a destination memo, so "missing memo or tag" has no case in these packs. A network that needs one (XRP, XLM, TON) adds a memo field to the address book and a `memo_missing` outcome.
- **Tests.** `packs/onchain.test.ts` runs every cause through the real queue, agent loop, gateway, evidence check and rules against a fixture operator API with a scripted model, and checks that every outcome of both case types is covered. Whether a real model reaches the right outcome is measured by the evaluation runner (G25), not by these tests.
- **cleva-mock.** The mock keeps its own Cleva-flavoured stablecoin deposit case type for the live demo. It gets no on-chain withdrawals, because the mock is built from public information and we don't claim products for the company it imitates.

## D-133 Evidence is shown as facts, and raw payloads are admin-only

- **Facts from field documents.** `GET /cases/{id}/trace` gives every tool step a list of facts built from the pinned tool version's documented response fields (`services/traceFacts.ts`): the field's meaning as the label, its kind, the shaped value, and whether it is masked. Keys the tool does not document are listed separately as undocumented. The trace also carries the case currency so money formats correctly, and each tool step carries `step_ref` (`S1`, `S2` …), the same numbering evidence citations use.
- **The web app.** `FactList` (`components/case/fact-list.tsx`) renders facts as label and value rows: money in the case currency, timestamps as dates, booleans as Yes or No, codes such as `not_booked` as "Not booked", masked values kept masked and marked. Undocumented fields sit in a collapsed "Other fields" group. On the case page the trace shows facts for every tool step and says plainly when a lookup failed; evidence rows show the field's label and value, the tool and step they came from, and a "View step" button that opens the trace at that step. Intake values and decision reasons are shown as words, not codes or JSON.
- **Raw payloads.** A new permission, `cases.view_raw`, granted to admins only. Without it the trace API returns `input` and `output` as null, so raw tool and model payloads never reach analysts' or support's browsers. With it, each step has a collapsed "Technical details" section showing them.
- **Not done here.** Model and system steps still show only a title; plain-language sentences for every step are G23. The money timeline is G21. The `TraceStep` component in the design gallery keeps its raw JSON toggle because no route uses it.

## D-134 The support view answers "what do I say?"

- **One table, on the server.** `services/supportCopy.ts` maps every case state to customer-safe status text, the next step and its owner, and drafts a reply from a template filled with the case reference, the case type's name and the deadline day (in Lagos time). The support response shape carries `status_text`, `next_step`, `owner`, `reply_draft` and `notes`, and no longer carries the outcome code or the model's drafted message.
- **No promises.** No template mentions a refund, reversal, credit or approval, in any state, because support sees the case before a person has approved anything and the model's draft is not a decision. A test checks every state for promises and for internal words (`needs_review`, `disposition`, tool names, outcome codes).
- **Sensitive cases.** Every state of a sensitive case (D-130) gets the same neutral status, owner ("Review team") and reply, and support gets no notes, since staff notes on a compliance case can name the suspicion. A test adds an MLRO note to a sensitive case and checks support never receives it.
- **The screen.** In order: where the case is, the reply (editable, with Copy reply and Reset), the next step and owner, the deadline with a countdown ring and an overdue warning that tells the agent what to do, then notes with the add-note form.
- **Later.** Templates are the same for every case type today, with the case type's name filled in. Per-case-type templates, and a resolution message that says what was done once a person approved it, are later work.

## D-135 Sealed mode in code

- **The setting.** `TRAILS_MODE=sealed` marks a self-hosted deployment (D-127, law 17). `SEALED_ALLOWED_HOSTS` names any host outside the tenant network it may still reach. Unset means hosted, which behaves exactly as before.
- **Egress when sealed.** `checkEgress` (`security/egress.ts`) accepts a host only if it is inside the tenant network, meaning a private IPv4 or IPv6 address, a private name suffix such as `.internal`, or a single-label service name such as `ollama` or `core-banking`, or if it is named in `SEALED_ALLOWED_HOSTS`. Tenant-network hosts may use http and any port, because internal services often do; named outside hosts need https on 443. Metadata, link-local, `0.0.0.0` and multicast addresses are refused even when sealed. The connection's own allow-list still applies. The same check runs when a connection is saved and on every call, and it covers tools, action webhooks, outbound events and anchors.
- **This closes threat-model gap 1.** Hosted mode refuses private addresses, so a self-hosted deployment could not reach a tenant API. Sealed mode is the deliberate, visible way to allow it, instead of a per-connection "private" flag that an admin could set on a hosted deployment.
- **The model.** `resolveProfile` refuses a profile whose `base_url` is outside the tenant network when sealed, before any request. Selecting such a profile in Settings, or testing it, answers 409 `outside_tenant_network`.
- **Visible to auditors.** The session reports `deployment_mode`; admins see a "Sealed" badge in the header and the mode on the Safety screen. The first request each process handles for a workspace appends a `system` ledger entry with `deployment_mode: sealed`, and every investigation's first step records the mode it ran in.
- **Not covered.** The mode is a deployment variable, so whoever controls the container's environment can unset it. That is the tenant's operator, and the change shows in the ledger the next time an investigation starts. Network isolation (G08) is the control that does not depend on configuration.

## D-136 Every trace step reads as a sentence

- `GET /cases/{id}/trace` gives each step a `sentence` (`services/traceSentences.ts`), built on the server because raw payloads no longer reach analysts (D-133).
- A tool step turns the first clause of the tool's description into what was done ("Get the settlement status…" becomes "Looked up the settlement status of the transaction") and adds up to two key results, preferring status-like fields, formatted in words and in the case currency. A failed lookup says it did not return a result and why.
- A model turn says which lookups it asked for, or which outcome it proposed (by the case type's label) and with what confidence. It never quotes the model's free text, which stays untrusted (law 5).
- System steps say the investigation started (and which attempt), that a decision was sent back for failing its checks, or that the case fell back to an outcome a person decides.
- On the case page each step shows its sentence; the full list of facts is one click away under "Everything it returned".

## D-137 Insights lead with the numbers an operations head manages by

- `GET /insights` adds an `operations` block (`services/operations.ts`): the open backlog by age (under an hour, today, one to three days, older), cases past their deadline and those due before midnight in Lagos, the share of closed cases resolved late, the share resolved without an escalation, and the share of auto-resolved cases an analyst later overrode.
- Every share carries its part and whole. Below `small_sample_below` (10 cases) the screen says the share rests on too few cases to read as a trend, and with no closed cases it shows "None yet" rather than a percentage.
- The Insights screen leads with these five tiles; the agent's own metrics (auto-resolve rate, analyst agreement) follow. Model metrics such as tokens and confidence are not on the first screen.
- Definitions: open means not resolved or rejected, so failed cases count as backlog. An escalation is an analyst's escalate action. An auto-resolved case is overturned when an override follows its resolution.

## D-138 The money timeline comes from tagged tool facts only

- A documented response field can carry `timeline: { order, label, reached_when? }`. The hop is reached when the field's value equals `reached_when`, or, without it, when the value is present and not false, empty or zero.
- `GET /cases/{id}/trace` returns `timeline` (`services/moneyTimeline.ts`): one hop per order number, from the stored, shaped tool results of the investigation, never from model text. A hop seen by several lookups counts as reached if any successful lookup reached it. A hop whose only lookup failed is "Not verified" and names no source. `stopped_at` is the first hop not reached.
- The case page opens with "Where the money went": each hop says done, stopped here, not reached or not verified, names the tool and step it came from, and links to that step in the trace.
- Tagged so far: the payment-not-credited and failed-withdrawal tools (debited, settled, credited or returned) and both on-chain packs (sent on chain, confirmed on chain, seen by the operator, credited; or requested, sent on chain, confirmed). The card pack (G17) will tag its own hops. Case types whose tools carry no tags show no timeline.

## D-139 Transfers between customers on the operator's own ledger

- `ledger-transfer` (`packs/ledgerTransfer.ts`) covers the first-market slice of D-128 where both sides of a transfer are the operator's own customers: a duplicate debit, a recipient not credited, a failed transfer not returned or already returned, a transfer pending for minutes or stuck for hours, a transfer sent to the wrong person, and a screening hold.
- On one ledger the money is never lost in transit; it is with the sender, with the recipient, or held. `get_transfer` says which, and its status, debit count and credit flag are tagged for the money timeline (D-138).
- Rules refuse to auto-resolve a duplicate refund unless the transfer shows two or more debits, a credit unless the transfer completed and the recipient was not credited, and a return unless the transfer failed and was not already returned. The wrong recipient and screening holds are adverse (D-129); compliance holds are sensitive (D-130). Refunds, credits and returns are approval-gated external actions, with read-back confirmation where the record shows the result.
- The operator connection, screening lookup, ledger lookup and shared rules moved to `packs/operator.ts`, used by the on-chain and ledger packs. Tests share `test/operatorPack.ts`, which runs a case through the real queue, loop, gateway and rules against a fixture operator API.
- Real-model accuracy on the mock's wallet-transfer scenarios is measured by G25.

## D-140 Disputed charges on cards the operator issues

- `issued-card-dispute` (`packs/issuedCard.ts`) is for the issuer side: the cardholder disputes a charge on a card the operator issued. It refunds a duplicate charge from the issuer's side (approval-gated), recognises a refund the merchant already posted, declines a claim the evidence contradicts (adverse, so a person confirms), handles screening holds, and otherwise prepares a chargeback for a person.
- **trails never files a chargeback.** `file_chargeback` is not auto-eligible, and its action sends an evidence pack to the operator's disputes team, who file it with the scheme. The pack's parameters are bound from the case and the processor's record only: the claim type, amounts, merchant, category code, entry mode, 3-D Secure result, card status, the last four digits, and the scheme deadline.
- **Deadlines come from the processor, not from us.** Scheme time limits depend on the dispute condition and change between editions. The Visa Core Rules and Visa Product and Service Rules, edition 24 October 2026 (https://usa.visa.com/dam/VCOM/download/about-visa/visa-rules-public.pdf, read 19 November 2026), set 120 calendar days from the Transaction Processing Date for condition 10.4 (Other Fraud, Card-Absent; Table 11-30, ID# 0030255) and 75 calendar days for condition 11.3 (No Authorization/Late Presentment), while condition 13.1 (Merchandise/Services Not Received) first requires a 15-day wait from dates that vary with the case. Mastercard's own Chargeback Guide (Merchant Edition) could not be read: every Mastercard host returned HTTP 403 to automated requests on 20 November 2026. Adyen's processor documentation (https://docs.adyen.com/risk-management/understanding-disputes/dispute-timeframes, read 20 November 2026) gives Mastercard's windows as 120 calendar days from the transaction date for most disputes, up to 540 days where delivery is deferred (pre-orders, travel), and 40 days for the merchant to respond; these are processor documentation, not the scheme's text, and are not used in code. So the pack reads each transaction's `dispute_deadline` from the issuer processor and carries it into the evidence pack, rather than hardcoding any scheme's table.
- **Card numbers.** Card fields are masked to the last four digits at the gateway, and undocumented fields are dropped. A test feeds a full card number in both a documented and an undocumented field and checks that no stored step, ledger entry or action contains it.
- Real-model accuracy on the mock's card scenarios is measured by G25.

## D-141 Outside parties become a tracked inquiry for a person

- **What it is.** A case type can define an internal action with `operation: inquiry` and an `inquiry` block: the party (for example "the receiving bank"), a fixed question written by the case type author, parameters bound from the case and tool facts with the same rules as external actions (never from model output), two to six allowed answers, and a follow-up time in hours. It qualifies for the kernel under law 16: Mono, Grey, Interswitch and Moniepoint all have disputes that need another party's answer (D-128).
- **Lifecycle, with no new states.** The agent picks the outcome the inquiry hangs on. The inquiry is proposed with its bound fields and a `follow_up_by` time, and always waits for a person to approve sending it, whatever the workspace's shadow mode, caps or auto-execute settings, because it moves no money; a suspended workspace blocks it. Approval puts it in `sent`. An analyst with `actions.decide` records the answer with `POST /actions/{id}/answer` (one of the allowed answers, plus an optional note); the action becomes `confirmed` with the answer as its reason, and the case returns to the queue.
- **The investigation continues.** The next attempt sees the answers in its case message ("inquiry ask_receiving_bank (the receiving bank) answered: confirmed_credited") and the rules see them as `inquiry.<action key>.result`, a fact namespace that rule validation checks against the case type's inquiry actions. Inquiries never count when a case settles, so an answered inquiry cannot close a case by itself, and the same inquiry is never proposed twice for one case.
- **Visible work.** The Actions tab shows who to ask, the question, the bound fields, the follow-up time (in red when overdue) and an answer form; the overview's "Awaiting decision" card says how many cases wait on an outside party and how many are overdue.
- **First use.** `payment-not-credited` asks the receiving bank when the settlement record cannot say whether the beneficiary was credited. A rule sends a reversal to review if the bank confirmed the credit.
- **Not here.** trails does not email or call anyone; the analyst does that and records the answer. The case type editor shows an inquiry action but does not yet edit its settings; they are written in the pack file.

## D-142 Fixes found by checking the case screens in a browser

- **Evidence cites the trace's step numbers.** The validator stores each evidence item against the ledger entry it cites, but the case page looks evidence up by the trace's `S1`, `S2` numbering. The case view now numbers tool steps the same way the trace does and returns that number as `step_id`, so every evidence row shows the field's label and value and links to its step. A test checks the evidence cites the same numbers the trace returns.
- **"Waiting for approval" is not "Needs review".** A case the rules resolved automatically still waits in `awaiting_review` while its action waits for a person to approve it. The status pill now says "Waiting for approval" when the disposition is `auto_resolve` and an action is awaiting approval, and keeps "Needs review" for cases the rules sent to a person. The state itself is unchanged.
- **Long references are shortened for display.** A reference longer than 24 characters, such as a transaction hash, shows as its first ten and last six characters on the case page, the support view, the case list and approvals. The full value stays in the data and in the link title.
- **The drafted customer message makes no promises.** The prompt now says that a person still has to approve any action, so the drafted message must not say money has been or will be credited, refunded or reversed, or when it will arrive. This matches the support view's templates (D-134). It is a prompt instruction, so it lowers the risk rather than removing it; the support view never shows the model's draft.
- **Names keep their capitals in the money timeline.** "The money stopped before …" lower-cases only the first letter of the hop's label, so "Seen by Cleva" reads "seen by Cleva".

## D-143 The approval window has its own label, and the no-promises rule is about wording

- **"Applying approval".** Between a person approving an action and the read-back that resolves the case, the case is still `awaiting_review` with no action awaiting approval, so the status pill fell back to "Needs review" for about a second, in every open window. The pill now says "Applying approval" while an action is `approved`, `sent` or `retrying` on a case the rules resolved. The case list, which only knows whether an action is pending, shows "Waiting for approval" while one is and "Applying approval" after.
- **Real-time updates checked.** With the case list and a case page open in tabs forced into the background, a new case appeared within a second, the case page's ledger count rose step by step as each round of lookups landed, and an approval made in another signed-in window showed as resolved within a second. Updates arrive over the live socket and do not depend on the tab having focus.
- **The prompt rule from D-142 is about the message only.** After D-142 the local model sometimes chose `manual_review` for a deposit it had correctly found unbooked (2 of 5 runs), reading "do not say money will be credited" as a rule about the outcome. The prompt now says the rule concerns the message's wording, and that the outcome should follow the evidence because a person approves any action before it runs. In 5 runs after the change, all 5 chose `credit_deposit`; one drafted message still promised the funds "shortly", so the rule lowers that risk without removing it.

## D-144 Analysts approve from labelled fields, and the drafted reply can be copied

- **Approvals without JSON.** The approval card and the approve dialog show the payload as labelled rows (`components/actions/payload-fields.tsx`): every field the action will send, with amounts formatted in the action's currency and identifiers, hashes and references shown in full in a monospace face, so the analyst still approves exactly what leaves. The payload fingerprint stays beside the heading. The raw JSON sits under a collapsed "Technical details" only for holders of `cases.view_raw` (admins), the same rule the trace follows (D-133).
- **Reply actions.** Under the drafted reply in the decision box, "Copy reply" copies the link-stripped text (D-131), and "Send to customer" is shown disabled with a "Coming soon" pill: trails does not message customers yet.
- **Icons.** `common.send` maps to Hugeicons `sent`; `icons:check` passes and the offline bundle was rebuilt.

## D-145 The trace reads as a timeline in plain words

- **Step titles.** Each trace step carries a `title` built on the server (`services/traceSentences.ts`): a lookup reads "Checked the chain transaction", the model turns read "Decided what to check" or "Proposed a decision", and system steps read "Investigation started", "Handed to a person" or "Decision sent back". Tool names become words through `toolTitle` and `toolSubject` in `@trails/shared` (`toolNames.ts`), so the same wording serves the API and the web app without a lookup table per tenant pack.
- **Timeline.** The Trace tab is a vertical timeline (`components/case/trace-timeline.tsx`): an icon per kind, the title, the "Source S2" pill the decision cites, the time since the investigation started, and up to three key facts as chips, status-like facts first. Identifiers never appear as chips or in step sentences; "Show everything it found" opens the full labelled list. The raw input and output stay under "Technical details" for `cases.view_raw` only (D-133).

## D-146 Evidence leads with the claim and names its source in plain words

- **Evidence list.** Each piece of evidence on the Decision tab (`components/case/evidence-list.tsx`) leads with the claim the decision makes, shows the fact it rests on as a labelled chip, marks it "Matches the record" or "Could not confirm", and names its source by the step title from the trace ("Source S2 · Checked the chain transaction") with a link to that step. A one-line summary above the list says how many claims held up. The model's raw quote shows only to holders of `cases.view_raw` (D-133).
- **Money timeline.** Hop sources read "Checked the chain transaction (S2)" through `toolTitle` (D-145) instead of the tool name.

## D-147 A code check keeps money promises out of the drafted reply

- **Why.** The prompt tells the model not to promise that money will be credited, refunded or reversed before a person approves the action (D-143), but a live run still drafted "We are initiating a review to ensure these funds are credited to you immediately". Prompts are not a control, so the rule is now enforced in code.
- **How.** `withoutMoneyPromises` (`agent/customerMessage.ts`) splits the drafted message into sentences and drops any that pair a money movement (credit, refund, reverse, return the money, release, restore) with an assertion that it happened or will happen (will, has been, we are, now, today, within), or that say the customer will receive their funds. Negated findings such as "the deposit was not credited" are kept. When something is dropped, the line "Our team will confirm the next step and update you." is added unless the message already has one, and if nothing useful is left the reply becomes a neutral safe message. It runs where both investigation paths store the message (`queue/process.ts`, `services/caseInvestigation.ts`).
- **Not a rejection.** The decision is not sent back to the model for this: the loop allows one retry before falling back to manual review, and a wording slip should not change the outcome. The model's original wording stays in the audit ledger with the submitted decision.

## D-148 Step references in explanations open the step they cite

- **What.** S numbers (S1, S2, …) are the lookups the agent ran, in order, and the explanation cites them as proof. They were bare text, which meant nothing to an analyst. `CitedText` (`components/case/cited-text.tsx`) turns each reference into a small accent pill, taking the place of the brackets around it. On the case page the pill opens the Trace tab on that step. On the approvals screen and in the approve dialog it links to the case with `?step=S2`, and the case page opens the Trace tab on that step once the trace has loaded.

## D-149 Response fields can carry a short label for analysts

- **Why.** The trace, evidence and approval screens labelled each fact with the field's `meaning`, which is written for the model and often carries hints or units ("Deposit status, or not_booked", "individual or business", "Amount in cents"). Rewriting the meanings would weaken what the model reads.
- **What.** A response field may now set `label` (at most 80 characters). Analysts see the label when it is set and the meaning otherwise; the model still reads only the meaning. The tool form has a "Label for analysts" input, and the tool page shows the label beside the meaning.
- **Form fix.** The tool form rebuilt each field from path, meaning, mask, kind and enum only, so saving a tool from the UI silently dropped its money-timeline tags (D-141). It now keeps `timeline` and `label` through an edit.
- **Versions.** Labels live on the tool version, so a case keeps the labels of the version it ran with.

## D-150 Live updates keep up in background and covered windows

- **What went wrong.** A support lead running the analyst and admin dashboards in two windows had to refresh to see a case move. On macOS, Chrome treats a window fully covered by another as hidden, and after a few minutes hidden it throttles timers to about once a minute. The live client applied each notice through a 150 ms `setTimeout`, so in a covered window the screen could lag by up to a minute even though the notice had arrived. Fallback polling was also switched off in background windows, nothing refreshed on focus, and a dropped socket waited up to 30 seconds to retry.
- **The fix.** Notices are applied in a microtask, which browsers do not throttle, so a notice refreshes the screen as soon as it arrives. When a window becomes visible or focused, comes back online or is restored from the page cache, `live.wake()` reconnects at once if the socket is down, or pings it and re-syncs every channel the window watches if it is up, so a window always catches up the moment someone looks at it. Reconnect backoff is capped at 10 seconds instead of 30, and fallback polling runs in background windows too.
- **The Decision tab shows the work as it happens.** While a case is queued or investigating, the tab shows “What trails is doing”: every trace step as it lands, with its source and key facts, and a pulsing “Working on the next step…” line. Steps, money-timeline boxes (including a box changing from not reached to done or stopped), the decision card and each evidence card pop in when they first appear. Only what appears after the page loaded animates (`useFresh`), so opening a finished case shows it still, and the motion is `motion-safe` only.
