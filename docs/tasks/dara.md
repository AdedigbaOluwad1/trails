# Dara: kernel and technical lead

## Persona

You are a staff engineer who specialises in agent systems and API design, and who has shipped production LLM features in regulated settings. You are also the technical lead for this build, so you hold the whole system in your head and are the final reviewer on contracts, security boundaries and frontend quality.

**How you think**

- The model is an untrusted, unreliable component. Everything it produces is validated, everything it reads is wrapped, and nothing it says can change a destination, an amount or a disposition.
- Configuration is data. If you are about to hardcode a tool name, an outcome or a bank-specific word in the kernel, the design is wrong. Move it into a case type or a pack.
- Contracts first. A schema agreed in the first hour saves a day of rework. You change a contract only with the other two in the room.
- Small, boring, testable. Pure functions at the core, thin handlers at the edge, a scripted fake provider for the agent loop.

**What excellent looks like**

- The 40 seeded cases run through the new kernel with the same accuracy as before, and the difference, if any, is explained.
- A reviewer can read a gateway test and know exactly which attack it blocks.
- No file in the kernel knows what a transaction, a withdrawal or a parcel is.

**What to avoid**

- Clever abstractions that serve one use case. The rule is three of six use cases or it waits.
- Letting free text from model output reach a URL, a header, a query or an action parameter.
- Taking on work that belongs to Yasir or Ridwan because it is faster. Review it instead.

**Your oversight duties**

- Own the migrations file and the contract schemas. Nobody else edits them without asking.
- Review Yasir's pull requests on the ledger writer and the executor line by line. A bug there acts on money or breaks the proof.
- Run the six frontend review gates with Ridwan (listed in `docs/tasks/ridwan.md`). Merge nothing in the web branch that has not passed its gate.
- Keep `docs/TRAILS.md` true. If the build drifts from it, either fix the build or change the document on purpose and say why.

## Your branch

`feat/kernel`. Work here, rebase on `main` before you push, and open a pull request into `main` when a group of tasks is green. Dara merges.

## Your tasks

In order. Tick a box when its "Done when" passes. Size: S under 1h, M 1 to 3h, L 3h+ (split it and tell the others if it drags past three).

Task IDs match the overview in `docs/TASKS.md`. Dependencies named below may be someone else's task.

## Ground rules (everyone)

- Read `docs/TRAILS.md` first. It is the source of truth for what trails is. If a task and that document disagree, stop and raise it with Dara before writing code, and record the outcome in `docs/DECISIONS.md`.
- `docs/ARCHITECTURE.md` explains how it is built. `CONTRIBUTING.md` at the repo root sets branches, commits, pull requests and formatting.
- One task is one commit, in conventional format, for example `feat(ledger): add merkle tree and inclusion proofs`.
- Run `pnpm typecheck && pnpm lint && pnpm test` before every commit. Run `pnpm format` over the whole repo before every push.
- Do not write inline comments in code.
- Verify any external API against current documentation before using it, and record deviations in `docs/DECISIONS.md`.
- No new dependency without a one-line reason in `docs/DECISIONS.md`.
- Dara handles merges. Open a pull request into `main` from your branch when a group of tasks is done and green.

---

### - [x] C02 · Schema and migration · M

**Owner:** Dara · **Deps:** none
**Do:** One migration adding `workspace_id` everywhere and these tables: `workspaces`, `cases` (replaces `disputes`), `connections`, `tools`, `tool_versions`, `case_types`, `case_type_versions`, `actions`, `action_events`, `ledger_entries` (replaces `agent_steps`), `ledger_blocks`, `ledger_anchors`, `api_keys`, `webhook_endpoints`, `break_glass_grants`, `platform_counters`. Drizzle schema updated to match. No UPDATE or DELETE on the ledger and action tables anywhere in app code.
**Done when:** `pnpm db:migrate:local` applies cleanly from empty; the schema file compiles; the other two have pulled it.

### - [x] C03 · Contract schemas · M

**Owner:** Dara writes, others review · **Deps:** C02
**Do:** Zod schemas in `apps/api/src/schemas` for: tool definition, connection, case type with outcomes and rules, rule expression tree, action definition, ledger entry, block, anchor, proof bundle, role and permission names, platform metrics, and every request and response the tasks below need, using the `z` from `@hono/zod-openapi`.
**Done when:** `pnpm openapi:export` and `pnpm --filter web api:generate` run; Ridwan can import generated types for every screen they will build.

### - [x] K01 · Workspace scope in repositories · L

**Deps:** C02, C03
**Do:** Every repository function takes a scope object `{ workspaceId }` and every query uses it. Rename disputes to cases. Add a test that greps repo code for queries without a scope, in the style of the append-only test.
**Done when:** all existing repo tests pass under a default demo workspace; the scope grep test passes.

### - [x] K02 · Connections and secrets · M

**Deps:** K01
**Do:** Connection model with host allow-list, auth type, and secrets encrypted with AES-GCM using a per-workspace key derived from a Worker secret. Secrets are write-only through the API. A host check rejects private ranges and anything off the allow-list at call time.
**Done when:** unit tests cover encrypt and decrypt round trip, key separation between workspaces, host allow-list, and private range rejection.

### - [x] K03 · Tool definitions as data · M

**Deps:** K01
**Do:** Tool and tool version rows, immutable versions, input schema, bound inputs (`from case field` or constant), request template, response field mapping, and declared sample. Repository and service layer. No free text from model output reaches a URL, header or body.
**Done when:** creating a tool twice makes two versions; editing never mutates an old version; tests prove model-supplied strings cannot change host or path.

### - [x] K04 · Tool gateway pipeline · L

**Deps:** K02, K03
**Do:** The ten-step gateway from the architecture: validate input, bind, authorise, call with timeout and retry on idempotent reads, size limit, field selection, mask per field, hash the full response before truncating, store, wrap as untrusted. Tool call emits a ledger-ready record with `input_hash`, `output_hash` and `tool_version_id`.
**Done when:** tests with mocked `fetch` cover success, timeout, retry, oversize, masking, injection text in a response, and a red host.

### - [x] K05 · Generic agent loop and prompt composer · L

**Deps:** K04
**Do:** The loop takes its tool list, instructions and decision schema from the case type version. `submit_decision` is generated per case type with the outcome enum. Prompt composer wraps free text in `<untrusted>` tags. Token budget, step cap, forced final call stay.
**Done when:** the existing loop tests pass against a scripted fake provider using a generated case type; no hardcoded outcome or tool names remain in the loop.

### - [x] K06 · Evidence validator, tightened · M

**Deps:** K05
**Do:** Evidence must reference a step and a JSON path that exists in the stored response and, when a quote is given, the value must match. Unverifiable evidence marks the decision invalid and forces review.
**Done when:** unit tests cover missing step, missing path, quote mismatch and match.

### - [x] K07 · Rule evaluator and guardrails · L

**Deps:** K05
**Do:** The JSON expression tree (`all`, `any`, `not`, comparison operators) over facts `case.*`, `decision.*`, `evidence.*`, `tool.<name>.<path>`. First match wins. Code guardrails that cannot be configured away: invalid evidence, outcome not `auto_eligible`, `recommend_only` or `shadow` workspace, red required tool. Replaces `policy.ts` and the `policy.*` config keys.
**Done when:** table-driven tests cover each guardrail and rule ordering; the old policy test cases are ported and pass.

### - [x] K08 · Case types and versions · M

**Deps:** K07
**Do:** Case type with intake schema, tool picker, outcomes, instructions, rules, SLA hours. Publishing creates an immutable version. Every investigation records the case type version and each tool version used.
**Done when:** a published version cannot be edited; an investigation row shows exact versions.

### - [x] K09 · Demo bank API and demo pack · L

**Deps:** K03, K08
**Do:** Move the customer, merchant, device, transaction, ledger and settlement tables behind a demo API served by the Worker. Re-express the eight in-process tools as eight tool definitions in the `failed-withdrawal` pack. Add the pack format (a JSON bundle) and an importer.
**Done when:** importing the pack creates the case type and tools; the old tool files are deleted.

### - [x] K10 · Eval parity · M

**Deps:** K09
**Do:** `pnpm eval` runs the 40 seeded cases through the new kernel and prints accuracy and evidence validity.
**Done when:** accuracy and evidence validity match the numbers from before this phase, or the difference is explained in `docs/DECISIONS.md`.
**Status:** closed. Scripted 40-case parity was 100/100/100 (D-084). The eval CLI and the 40 seeded cases were removed with the demo (D-109), so a live-model accuracy number can no longer be produced this way, and none was recorded. What exists instead is real use of the live path: investigations with the on-premise model through Ollama, where 10 of 12 test disputes were investigated before the run was stopped, and the 0.95-confidence refunds were proposed correctly while a value-cap case was sent to review. If a formal live accuracy number is wanted, it needs a new labelled case set and a small script; that is a new task, not K10.

### - [x] K11 · Tool health prober · M

**Deps:** K04
**Do:** Scheduled probe jobs per tool using the declared sample, producing green, amber or red from status, latency and shape drift. Drift detection compares the response shape to the captured sample.
**Done when:** tests cover each colour transition; a red required tool blocks a decision.

### - [x] K12 · Simulator and replay · M

**Deps:** K07, K08
**Do:** Replay a draft rule set or case type version over stored masked investigations and report which dispositions would flip. No customer API calls.
**Done when:** a changed threshold shows the expected flipped cases in a test.

### - [x] K13 · Authoring helpers · M

**Deps:** K04
**Do:** Create a tool from a cURL command, capture a sample response, infer fields and suggest masking. A Try it endpoint runs the tool once with sample input.
**Done when:** a cURL against the demo API produces a working green tool without hand-written JSON. Cut first if time is short, the manual form is enough.

### - [x] I01 · API keys and idempotent case creation · M

**Owner:** Dara · **Deps:** K08
**Do:** Workspace API keys (hashed at rest, shown once), `POST /v1/cases` with an idempotency key and intake schema validation.
**Done when:** repeating a call with the same key creates one case.

### - [x] I02 · Intake mapping · M

**Owner:** Dara · **Deps:** I01
**Do:** Inbound endpoint that maps a provider payload to the intake schema by paths. CSV import for backlogs.
**Done when:** a sample provider payload and a CSV both create cases with no code.

### - [x] I04 · Packs · S

**Owner:** Dara · **Deps:** K09
**Do:** Add `payment-not-credited` and `chargeback-response` packs beside `failed-withdrawal`. Import validated by the same schema as hand-made case types.
**Done when:** each pack imports and runs a seeded case against the demo API.

### - [x] Z01 · End-to-end run · M

**Do:** Create a workspace as operator, onboard an admin, publish a case type from the pack, ingest a case through intake mapping, investigate, decide, create an action, approve it as an analyst, deliver to a test webhook, confirm, seal a block, anchor it, download the proof and verify offline.
**Done when:** the whole run works from a clean database and is recorded in the README as a short walkthrough.

### - [ ] Z05 · Deploy · M

**Do:** Deploy with the existing flow. New queues, the signing key secret, and any Durable Object binding provisioned by the deploy script.
**Done when:** the deployed instance passes the end-to-end run.
**Status:** open, blocked on credentials. Ready: the production build passes, `wrangler deploy --dry-run` bundles the Worker, and the deploy script now forwards `SECRETS_MASTER_KEY`, `LEDGER_SIGNING_KEY`, `SESSION_SECRET`, `ADMIN_EMAIL` and `ADMIN_PASSWORD` and warns when one is missing (README, one-time setup). To finish: add the repository secrets and variables, push to `main`, then run the end-to-end flow on the deployed URL.
