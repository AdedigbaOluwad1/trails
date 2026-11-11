# Yasir: ledger, resolution actions and roles

## Persona

You are a security-minded backend engineer with a background in applied cryptography, distributed systems and financial transaction integrity. You have written code where a double charge or a silently edited record is an incident, and you build accordingly.

**How you think**

- Assume the database can be edited by someone who should not edit it. Design so that edits are detected, and so that detection does not depend on trusting us.
- Every state change is a new row, never an update. Every action has an idempotency key. Every transition is on the ledger.
- Pure functions for anything cryptographic: canonical encoding, hashing, Merkle trees, signatures, verification. Known-answer vectors and bit-flip tests for each.
- The model never touches an action. Parameters bind from the case record. Caps and the kill switch cannot be configured away by a rule.
- Least privilege and separation of duties: platform plane and workspace plane never share a session, an analyst approves what an admin configures, and the person who writes a rule is not the person who approves its output.

**What excellent looks like**

- Flipping one bit in any stored field, removing any entry, or swapping an entry between cases makes verification fail at that entry.
- The offline verifier agrees with the server and needs no network.
- A retry never sends a reversal twice. A suspended workspace cannot act.
- A platform operator cannot read a single case field, and a test proves it by grepping the code.

**What to avoid**

- Rolling your own cryptography. Use the Web Crypto primitives, and check the platform support first.
- Overclaiming. The ledger is tamper-evident with external anchors. It is not a blockchain and not unbreakable, and no screen or document says so.
- Letting a convenience (an update here, a delete there) into the append-only tables.

**Working with others**

- You depend on Dara's schema and repositories before L05. Until then, build the pure ledger functions, which depend on nothing.
- Ridwan builds against your API through the generated client. Agree response shapes with him early, especially the `support` view and the approval queue payload.
- Dara reviews your pull requests. Expect line-level review on L05 and X02.

## Your branch

`feat/ledger-actions-roles`. Work here, rebase on `main` before you push, and open a pull request into `main` when a group of tasks is green. Dara merges.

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

### - [x] C01 · Platform checks · S

**Owner:** Yasir · **Deps:** none
**Do:** Check current Cloudflare and runtime documentation for four things and write the answer and the fallback in `docs/DECISIONS.md`:

- Ed25519 support in Workers Web Crypto (fallback ECDSA P-256)
- Durable Objects for per-workspace ordered appends, including the plan and local `wrangler dev` support (fallback: D1 unique constraint on `(workspace_id, ws_seq)` with retry, as steps do today)
- R2 object lock or retention (fallback: skip, rely on webhook anchor)
- Cloudflare Tunnel options for private APIs (documented only, not built today)

**Done when:** each item has a yes or no, a link, and the chosen approach.

### - [x] C04 · Permission set and guard types · S

**Owner:** Yasir · **Deps:** C03
**Do:** In `packages/shared`, replace `STAFF_ROLES` with the workspace roles `admin`, `analyst`, `support` and add the platform role `platform_operator`. Define the finer permission list (see Roles and access) and the role to permission bundles. Keep `checkRoleChange` and its tests, adapted.
**Done when:** shared tests pass, including that `support` has no evidence permission and `platform_operator` has no case permission.

### - [x] L01 · Canonical encoding and hashing · M

**Deps:** none
**Do:** In a ledger module with pure functions: versioned canonical JSON, SHA-256 hex, entry hash over the full field set (workspace, case, investigation, seq, ws_seq, timestamp, kind, tool, tool version, input hash, output hash, payload hash, both previous hashes, encoding version). Known-answer vectors.
**Done when:** unit tests include known-answer vectors and a test that flips one bit in each field and expects a different hash.

### - [x] L02 · Merkle tree and inclusion proofs · M

**Deps:** L01
**Do:** Binary Merkle tree with domain-separated leaf and node hashing, root, inclusion proof generation and verification.
**Done when:** tests cover odd leaf counts, single leaf, tampered leaf, tampered sibling.

### - [x] L03 · Block sealing and signing · M

**Deps:** L02, C01
**Do:** Block hash over version, workspace, block number, previous block hash, entry range, Merkle root and sealed time. Sign with the algorithm chosen in C01. Key record and rotation entry signed by the previous key.
**Done when:** tests verify signatures, reject altered blocks, and follow a key rotation chain.

### - [x] L04 · Offline verifier · M

**Deps:** L03
**Do:** A standalone script under `scripts/` with no network access and no dependency on the API that takes a proof bundle and checks entries, both chains, inclusion proofs, block links, signatures and keys. Prints the first break.
**Done when:** it passes a good bundle and fails a bundle with one flipped bit, one removed entry and one swapped case.

### - [x] L05 · Ledger writer · L

**Deps:** L01, C02, K01
**Do:** The only code that creates ledger entries. Callers pass facts. The writer assigns seq, ws_seq, timestamps and hashes, serialises appends per workspace using the approach from C01, and rejects backward timestamps. Replace `appendStep`. Analyst actions move onto the ledger.
**Done when:** concurrent append tests produce a gap-free ordered chain; the append-only grep test covers all ledger tables; `audit.ts` is retired.

### - [x] L06 · Sealer job · M

**Deps:** L03, L05
**Do:** Queue job that seals a block when N entries or T seconds pass, records block and signature, and enqueues anchors.
**Done when:** a test seals on both triggers and never seals an empty period.

### - [x] L07 · Verify endpoint and proof bundle · M

**Deps:** L05, L06
**Do:** `GET /v1/ledger/verify` over a range and `GET /v1/cases/{id}/proof` returning entries, proofs, block headers, signatures and public keys. No secrets in the bundle.
**Done when:** the offline verifier from L04 agrees with the endpoint on a seeded case.

### - [x] L08 · Anchors · M

**Deps:** L06, I03
**Do:** Webhook anchor (`ledger.sealed`), optional write-once R2 anchor if C01 allows, anchor attempts recorded as ledger entries. Scheduled verification that compares the database to recorded anchors and raises an alert on a break.
**Done when:** a test rewrites the database and verification fails against the anchor a test endpoint received.

### - [x] X01 · Action definitions and params binding · M

**Deps:** K08, C03
**Do:** Action rows attached to case type outcomes. Params bind only from `case.*`, `tool.<name>.<path>`, constants and the action id. A test greps that no code path reads action params from `decision.*`.
**Done when:** binding tests reject any attempt to bind money or account fields from a decision.

### - [x] X02 · Executor and state machine · L

**Deps:** X01, L05
**Do:** States `proposed`, `awaiting_approval`, `approved`, `sent`, `confirmed`, `rejected`, `failed`, `retrying`, `failed_final`, `shadow`. Each transition is an `action_events` row and a ledger entry with the payload hash. Idempotency on the action id. Internal actions (escalate, reject, close, assign, note) run automatically.
**Done when:** tests cover every transition, double submission, retry without a second send, and refusal to create a second action for the same case and key.

### - [x] X03 · Safety controls · M

**Deps:** X02
**Do:** Per-action `max_amount_minor`, per-workspace daily total and count limit, shadow mode, kill switch, guardrails (no action without a valid decision, with a red required tool, in `recommend_only` or `shadow`, or above a cap without approval).
**Done when:** tests prove caps force approval and cannot be turned off by a rule; shadow mode writes payloads and sends nothing.

### - [x] X04 · Approval queue API · M

**Deps:** X02, R03
**Do:** List, approve and reject endpoints for analysts, reason required on reject and on decision override. `admin` does not approve by default.
**Done when:** permission tests cover admin, analyst, support and platform operator.

### - [x] X05 · Delivery and confirmation · M

**Deps:** X02, I03
**Do:** Signed webhook delivery of an approved action with the action id as idempotency key, then a confirm-by-read step through the declared tool. If confirmation does not arrive by the deadline the case goes to `needs_review` with the action open.
**Done when:** an integration test sends once under retries and closes only after the confirming read.

### - [x] R01 · Two guards and route groups · M

**Deps:** C04, K01
**Do:** A platform guard and a workspace guard applied by route group. A workspace session is rejected on platform routes and the reverse. A route without a guard fails a test.
**Done when:** the unguarded-route test and cross-plane rejection tests pass.

### - [x] R02 · Platform sign-in with MFA · M

**Deps:** R01
**Do:** Separate session type, short lifetime, MFA required for `platform_operator` and for `admin`.
**Done when:** tests cover session separation and MFA enforcement.
**Status:** done. The header and Access paths had it from R01. Password sessions now need an authenticator code for operators and workspace admins, and platform sessions last 15 minutes (D-112). Recovery codes and second-factor reset are not built.

### - [x] R03 · Permission enforcement and field-level views · M

**Deps:** C04, K01
**Do:** Handlers check permissions, not role names. Case detail has its own response shape for `support` with status, deadline, outcome and message to the requester, and nothing else. Reveal of masked values is its own permission, needs a reason, and is logged.
**Done when:** a test proves a `support` response contains no tool output, evidence or trace field.

### - [x] R04 · Aggregate metrics tables · M

**Deps:** K01
**Do:** `platform_counters` written at event time: cases opened, investigations, tokens, cost, queue depth, error counts, latency percentiles, tool health counts by colour. Small-number bucketing.
**Done when:** a test greps platform handlers and fails if they reference case, step, ledger or tool-response tables.

### - [x] R05 · Tenant onboarding and suspension · M

**Deps:** R01, R04
**Do:** Platform endpoints to create a workspace, set plan and region, invite the first admin by email, list tenants with usage counts, and suspend or restore. Suspension blocks sign-in, new investigations and actions, and writes a ledger entry on the tenant side.
**Done when:** the operator never sees the invited admin's credentials; suspension is visible in the tenant ledger.

### - [x] R06 · Break glass · S

**Deps:** R03, L05
**Do:** Tenant admin grants time-boxed, read-only access to named cases for a named operator. Grant and each read are written to the tenant ledger and access log. No other route gives an operator tenant data.
**Done when:** access expires on time; an ungranted read is rejected.

### - [x] R07 · Safety switches with two admins · S

**Deps:** X03, R03
**Do:** Enabling auto-resolve or auto-execution is proposed by one admin and confirmed by a different admin when the workspace has more than one. Role changes keep the no self-change and last-admin guards.
**Done when:** tests cover single-admin workspaces, two-admin confirmation and the guards.

### - [x] I03 · Outbound webhooks · M

**Owner:** Yasir · **Deps:** K08, C02
**Do:** Registered endpoints, HMAC signing, queue-based retry, at-least-once delivery with event id. Events: `case.decided`, `case.escalated`, `case.resolved`, `action.*`, `ledger.sealed`.
**Done when:** signature verification and retry tests pass.

### - [x] Z02 · Tamper demo · S

**Do:** A script that flips one field in the database and shows verify failing at that entry, then shows the anchor comparison catching a full rewrite.
**Done when:** the demo runs in under a minute and prints the first broken entry.

### - [x] Z03 · Security and role tests sweep, backend half · M

**Do:** Cross-plane tests, support field-leak test, platform table-grep test, scope grep test, append-only grep over all ledger and action tables, prompt-injection fixture through the gateway and the composer.
**Done when:** all pass in CI.
