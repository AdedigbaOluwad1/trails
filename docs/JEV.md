# Routing investigation steps with Jev

Status: plan, not started. Nothing in this document is implemented.

## 0. What Jev is

Jev is TypeSafe AI's decision model, released in September 2026. It is not a chat model. One request carries a `state` (text or JSON) and a map of typed questions, and the answer is a typed decision with calibrated probabilities:

| Question type | You send                                             | You get back                                                                |
| ------------- | ---------------------------------------------------- | --------------------------------------------------------------------------- |
| `choice`      | instructions plus up to 255 named options            | `choice`, a probability per option, `confidence`                            |
| `score`       | instructions plus 2 to 10 ordered level descriptions | `score` (probability-weighted level), per-level probabilities, `confidence` |
| `noul`        | a yes/no statement                                   | `noul`, the probability of yes                                              |

Facts that shape this plan (verified on docs.typesafe.ai and the Braintrust and Lyzr write-ups on 2026-11-12):

- Endpoint `POST https://api.typesafe.ai/v1/systemone`, bearer key, JSON. Models `jev-latest` or a pinned version such as `jev-1.13.0`. SDK `@typesafe-ai/sdk`. Also listed on OpenRouter and Vercel AI Gateway. Not on Cloudflare AI Gateway, and not OpenAI-compatible, so it needs its own adapter.
- Price $0.042 per million input tokens, output free. Fixed overhead about 300 tokens per call plus about 20 per extra question. Latency 70 to 500 ms, independent benchmarks report 340 to 380 ms median.
- Questions in one request are evaluated in parallel and independently. Asking several costs almost no extra time.
- It generates no text, does no arithmetic, and does not treat input as hostile: prompt injection in the state can change its answer. `confidence` measures how peaked the distribution is, not whether the answer is right. It can return a valid answer that is wrong.
- Independent routing benchmarks: 80 to 91 percent accuracy on 5 to 77 way routing, calibration error under 0.1, so "trust the confident answers and fall back on the rest" works without tuning.

So the shape of the design is the one every Jev router uses: **Jev judges, code decides.** Jev scores how much intelligence a step needs. Our code owns the catalogue, the floors, the fallbacks and the final pick. That also keeps project rule 6 intact: a model never chooses anything that matters without a deterministic check around it.

## 1. What changes for whom

| Who               | Today                                                                                       | After                                                                                                                                                                                                 |
| ----------------- | ------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Platform operator | Sets `AI_PROFILES` (hosted and on-prem endpoints) in Worker vars, the same for every tenant | Maintains a model catalogue: name, endpoint, display name, intelligence 1 to 5, price, limits. Holds the TypeSafe key. Sees usage and cost per model and per tenant, and how often Jev was overridden |
| Tenant admin      | Picks a named profile in Settings and sees its model name                                   | Picks **Hosted** or **On-premise**. For on-premise, enters their own endpoint and tests it. Never sees the hosted catalogue                                                                           |
| Analyst           | Decision card says "Investigated by `<model>` · Hosted"                                     | Every model turn in the trace is labelled with the model that ran it and why: "Jev rated this step 2.3 of 3, routed to Sonnet 4.5". The decision card names who gathered and who decided              |
| Investigation     | One model for the whole run                                                                 | Cheap models gather, a stronger model decides, Jev tells us when gathering is done, and a failed model is swapped for the next one                                                                    |

With one model in the catalogue, no Jev call is made and every step goes to that model. Behaviour is identical to today.

## 2. Principles

1. **Jev judges, code decides.** Jev answers "how hard is this step" and "is the evidence sufficient". Code maps those to a model with floors it cannot cross: the decide phase never drops below intelligence 3, a quality failure always moves up a tier, and a low-confidence or failed Jev answer falls back to a fixed demand per phase.
2. **Routing never reads free text.** The state sent to Jev is built from structured facts: case type, intake fields that are not free text, amount bands computed in code, which tools ran and whether they succeeded, turn count, failures so far. Customer notes, merchant names and tool payload text are left out, because Jev does not resist injection. The worst an attacker could do is make a gather turn cheaper, and the floors bound that.
3. **Every routing decision is in the ledger.** The model step already goes into the hash chain. Jev's answer (score, probabilities, confidence), the candidates and the pick go into that step's input. No new ledger kind.
4. **Masked data only, as before.** Jev is a hosted third party and sees only what hosted models already see, and less. It is used only for `hosted` placement. On-prem tenants get the deterministic fallback, so nothing about their case goes off-site for routing.
5. **One model is a valid catalogue.** Single-model deployments keep working with no Jev key and no extra config.
6. **Provider code stays in `apps/api/src/ai/`.** The TypeSafe adapter, the catalogue and the router live in `apps/api/src/ai/jev/`. The loop talks to a router interface and never to Jev directly.
7. **The tenant's on-prem endpoint is tenant data.** It moves out of the global env into the workspace, encrypted with the same master key the connections use.

## 3. Concepts

### Model catalogue (operator-owned)

| Field                      | Meaning                                                                               |
| -------------------------- | ------------------------------------------------------------------------------------- |
| `name`                     | Stable key, used for `AI_KEY_<NAME>` and in the ledger                                |
| `display_name`             | What tenants see on a trace step. The operator decides whether it names the vendor    |
| `base_url`, `model`        | OpenAI-compatible endpoint and model id, as in today's profile                        |
| `intelligence`             | Integer 1 to 5 set by the operator. 1 is a small local model, 5 is a frontier model   |
| `price_in`, `price_out`    | Integer micro-dollars per million tokens. 0 when there is no per-token price          |
| `context_tokens`           | Context window. A model that cannot fit the transcript is not a candidate             |
| `parallel_tools`           | Whether the model is trusted with several tool calls in one turn                      |
| `timeout_ms`, `extra_body` | As today                                                                              |
| `status`                   | `active`, `draining` (finishes running investigations, takes no new ones), `disabled` |

Tiers shown to tenants are derived: intelligence 1 to 2 is **fast**, 3 is **balanced**, 4 to 5 is **thorough**. The ranking is code: sort by intelligence, then by blended price (input weighted 4:1 over output, the observed ratio from D-038).

### Placement (tenant-owned)

`hosted` or `onprem`. Replaces the config key `ai.active_profile`. `AI_PROFILE_KINDS` already has these two values and `provider_kind` in the API keeps its meaning.

### On-prem endpoint (tenant-owned)

A workspace on `onprem` has one or more endpoints of its own: `base_url`, `model`, optional key (encrypted), `extra_body`, `timeout_ms`, `intelligence`, prices. Version one allows one endpoint; the table allows several so the same ranking can apply later.

### Phase

The loop is split into phases so the router always knows what kind of work it is sending.

| Phase     | What happens                                                                                                                                                             | Floor        |
| --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------ |
| `gather`  | Tool-call turns. `submit_decision` is not offered. Ends when Jev says the evidence is sufficient, or the model replies with no tool calls, or the gather budget runs out | 1            |
| `decide`  | Full findings, all tools plus `submit_decision`, a small turn budget, then the forced final call                                                                         | 3            |
| `recover` | Any turn after a parse error, a rejected decision or a second empty reply                                                                                                | previous + 1 |

Today most runs already end in the forced final call (D-038), so moving the decision into its own phase changes little in practice and gives the strong model a clean hand-off.

### The Jev call

Made once per model turn, before the turn, only when there are at least two candidates with different intelligence. One request, two questions:

```json
{
  "model": "jev-latest",
  "state": {
    "case_type": "failed-withdrawal",
    "phase": "gather",
    "turn": 3,
    "turns_left": 5,
    "attempt": 1,
    "amount_band": "above_value_cap",
    "intake": { "reason_code": "FAILED_TRANSFER", "channel": "ussd" },
    "tools_available": ["get_transaction", "get_ledger_entries", "get_settlement"],
    "findings": [
      { "step": "S1", "tool": "get_transaction", "ok": true, "fields": 9 },
      {
        "step": "S2",
        "tool": "get_ledger_entries",
        "ok": true,
        "fields": 4,
        "has_credit_or_reversal": false
      }
    ],
    "failures": []
  },
  "questions": {
    "demand": {
      "type": "score",
      "instructions": "How much reasoning does the next investigation step need?",
      "criteria": [
        "A routine lookup: the next record to fetch is obvious from the case",
        "Several records must be read together to see what happened",
        "The evidence so far is incomplete or inconsistent and needs judgement to resolve",
        "A high-stakes judgement with contradictory evidence, fraud indicators or a large amount"
      ]
    },
    "sufficient": {
      "type": "noul",
      "instructions": "The findings gathered so far are enough to decide this case's outcome without more lookups"
    }
  }
}
```

The `state` is rendered by a pure function from the case row, the intake fields that are not free text, the case type definition and the steps so far. Field counts and the shaped boolean summaries that tools already return (such as `has_credit_or_reversal`) are included. Payload text is not.

Mapping in code:

- `demand.score` 0 to 3 maps to intelligence 1, 2, 3, 5. If `demand.confidence < 0.5` use the phase default (2 for gather, 4 for decide). Apply the phase floor, the quality-failure bump, the `attempt > 1` bump and the case type's `thoroughness` bump. Cap at 5.
- `sufficient.noul ≥ 0.8` on a gather turn ends gathering and the next turn is `decide`. Lyzr found the default 0.5 answers too eagerly; 0.8 is their recommendation and ours until we have labelled data.
- Pick the cheapest active candidate with `intelligence ≥ demand` whose context fits. If none meets it, take the highest available and record `demand_unmet`.
- Jev error, timeout (2 s cap) or unparseable answer: use the phase default and record `jev: "unavailable"`. The investigation never fails because routing failed.

Amount comparisons, counting turns and date logic stay in code, which is where Jev is weak.

### Failover

If the chosen model throws a `ProviderError` after the adapter's own retries, the router tries the next candidate up the ranking and records `failed_over_from` on the step. When no candidate is left the investigation fails as today. This closes GAPS C6 (hosted quota exhausted) without anyone touching settings.

### Hand-off between models

Models cannot be trusted to accept each other's assistant and tool messages (D-038 found Workers AI rejecting `content: null`; tool call id formats differ by vendor). When the model for a turn differs from the previous turn, the loop rebuilds the history as one neutral user message rendered from the steps so far:

```
Findings so far
S1 get_transaction({"transaction_id":"txn_…"}) → {"ok":true,"result":{…masked…}}
S2 get_ledger_entries(…) → …
```

Step ids are preserved, so evidence citations and `validateEvidence` keep working. When the model is unchanged, the raw transcript is forwarded as today. The render function is pure and unit-tested. Token cost is the same either way, since the whole transcript is sent every turn already.

### Cost

Each model step records usage. `cost_micro_usd = usage.input × price_in / 1e6 + usage.output × price_out / 1e6`, plus the Jev call's own input tokens at its price. Summed into the investigation, the tenant's daily counter and a per-model platform counter. At 8 turns with a 2k-token state each, Jev adds well under $0.001 per case against the $0.02 to $0.10 the investigation costs, and 0.3 to 0.5 s per turn.

## 4. What changes, by layer

### `packages/shared`

- Keep `AI_PROFILE_KINDS` as the placement enum. Add `MODEL_TIERS = ['fast','balanced','thorough']` and `tierOf(intelligence)`.
- Add `INVESTIGATION_PHASES = ['gather','decide','recover']`.
- Keep the permission key `model_profile.manage`; only its label changes. Renaming it would need a role bundle migration.

### `apps/api/src/ai`

| File                             | Change                                                                                                                                                                                            |
| -------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `profiles.ts`                    | Replaced by `jev/catalogue.ts`. `parseProfiles`, `resolveProfile`, `getActiveProvider`, `toPublicProfiles`, `profileKind`, `maskEndpoint` go or move                                              |
| `jev/client.ts`                  | TypeSafe adapter: `fetch` to `/v1/systemone`, bearer key, 2 s timeout, no retries (a miss falls back), Zod-validated response, key redacted from errors. Mockable `fetch` like the OpenAI adapter |
| `jev/questions.ts`               | The two question definitions above, versioned (`routing_rubric_v1`) so a rubric change is visible in the ledger                                                                                   |
| `jev/state.ts`                   | Pure render of the routing state from structured facts and steps. Unit test proves free-text intake fields and payload text never appear                                                          |
| `jev/catalogue.ts`               | Zod schema for an entry; load from `AI_MODELS` env (phase 1) or `platform_models` (phase 3); resolve keys from `AI_KEY_<NAME>`                                                                    |
| `jev/demand.ts`                  | `demandFor(phase, jevAnswer                                                                                                                                                                       | null, facts)`: phase default, floors, bumps, cap. Pure |
| `jev/rank.ts`                    | Candidate filter, blended price, `select(candidates, demand, estimatedTokens)`. Pure                                                                                                              |
| `jev/route.ts`                   | `createRouter({ catalogue, placement, onpremEndpoints, jev?, fetch })` returning `forTurn(phase, state) → { provider, model: ModelRef, routing }` with failover                                   |
| `jev/cost.ts`                    | `costOf(usage, entry)` integer micro-dollars                                                                                                                                                      |
| `jev/transcript.ts`              | Render steps so far into the neutral hand-off message                                                                                                                                             |
| `provider.ts`                    | Add `ModelRef { name, display_name, tier, placement }`                                                                                                                                            |
| `providers/openai-compatible.ts` | Unchanged                                                                                                                                                                                         |

### `apps/api/src/agent/loop.ts`

- `AgentRunInput.provider: LLMProvider` becomes `router: StepRouter`. Tests pass a scripted router.
- Split the single `while` into `gather` and `decide`; `recover` is a flag on the next turn. Gather ends on Jev `sufficient`, on an empty reply, or on budget.
- The `model` step input gains `{ phase, model: ModelRef, routing: { rubric, jev: { demand, sufficient, confidence } | 'skipped' | 'unavailable', demand, candidates, reason, failed_over_from?, demand_unmet? } }`. Output gains `cost_micro_usd`.
- When the model differs from the previous turn, rebuild `messages` through `jev/transcript.ts`.
- `profile: { name, model }` becomes `placement`. The investigation row's `model` is filled at the end with the model that produced the accepted decision.
- Keep `MAX_TOKENS_PER_TURN`, the nudge, the rejected-decision retry and the forced final call. `agent.max_steps` stays the total; `agent.decide_turns` (default 2) is carved out of it.

### `apps/api/src/agent/composer.ts`

- Gather phase wording: "Call the tools you need. When you have enough, reply without calling a tool." Decide phase keeps "Finish by calling submit_decision exactly once." Snapshot in `agent/__snapshots__` updated.

### `apps/api/src/config`

- Remove `ai.active_profile`. Add `ai.placement` (default from `AI_DEFAULT_PLACEMENT`) and `agent.decide_turns`.
- `ConfigService.aiActiveProfileFallback` becomes `aiPlacementFallback`. Callers: `app.ts` (two places), `queue/consumer.ts`.
- Existing `ai.active_profile` rows: dropped, the default applies. Nothing in production depends on them beyond the one demo workspace.

### `apps/api/src/db`

| Table                            | Change                                                                                                                                                                                                                   |
| -------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `investigations`                 | `profile` holds the placement. `model` holds the deciding model's `name`. Add `models_json` (per-model turns and tokens), `cost_micro_usd`, `jev_calls`, `phase_reached`                                                 |
| `agent_steps` / `ledger_entries` | No column change. Model, Jev answer and routing live in `input_json`; cost in `output_json`                                                                                                                              |
| `workspace_model_endpoints`      | New. `id, workspace_id, name, display_name, base_url, model, key_ciphertext, extra_body_json, timeout_ms, intelligence, price_in, price_out, context_tokens, status, last_test_at, last_test_ok, created_at, updated_at` |
| `platform_models`                | New in phase 3. A catalogue entry minus the key, plus `created_by`, `updated_at`                                                                                                                                         |
| `platform_counters`              | New metrics: `cost_micro_usd`, `jev_calls`, `jev_unavailable`, and per model `model:<name>:tokens`, `model:<name>:cost_micro_usd`, `model:<name>:failovers`                                                              |

Repos touched: `investigations.ts`, new `modelEndpoints.ts`, `platform.ts`. `services/platformCounters.ts` gains `recordModelUsage` and `recordJevCall`.

### `apps/api/src/queue` and services

- `queue/process.ts`: `getProvider(activeProfileName)` becomes `getRouter(scope, placement)`. `defaultProvider` builds the router from the catalogue, the workspace's endpoints and, for hosted placement with a configured key, the Jev client. `processCase` and `processDispute` pass the router. `failExhaustedCase` writes `profile: placement, model: 'none'`.
- `services/caseInvestigation.ts`: `CaseInvestigationDeps.provider` becomes `router`. Pass the case row, intake definition and config values so the routing state can be rendered. Record cost and Jev calls in `recordInvestigationCounters`.
- `services/disputeView.ts`, `routes/disputes.ts`, `routes/audit.ts`, `agent/caseFile.ts`: stop taking `aiProfilesJson`; `provider_kind` is read straight from `investigations.profile`.
- `services/evaluation.ts`: "models used" reads `models_json`. Add Jev override rate (how often the floors or fallbacks changed Jev's pick) to the summary, since that is the number that tells us whether the rubric is any good.
- `services/simulator.ts`: unchanged (replays stored decisions).
- `deploy/render.ts`: writes `AI_MODELS` with one Workers AI entry (intelligence 3) and `AI_DEFAULT_PLACEMENT=hosted`. `prepare-deploy.ts` keeps `AI_MODEL` and `AI_TIMEOUT_MS`. No TypeSafe key needed for a one-model deploy.
- `test/fakeProvider.ts`: add `createScriptedRouter({ modelA: script, modelB: script })` and `createScriptedJev([...answers])` so loop tests assert which model saw which turn and what Jev said.

### API routes and schemas

| Route                                             | Change                                                                                                                                                                                                                |
| ------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /config/ai-profiles`, `POST …/{name}/test`   | Removed                                                                                                                                                                                                               |
| `GET /settings/model-profile`                     | Becomes `GET /settings/ai` → `{ placement, hosted: { available }, onprem: { endpoints: [{ id, display_name, model, endpoint_masked, last_test }] } }`                                                                 |
| `PUT /settings/model-profile`                     | Becomes `PUT /settings/ai` `{ placement }`. Still writes a `config_change` ledger entry. Refuses `onprem` when the workspace has no working endpoint                                                                  |
| new                                               | `POST /settings/ai/onprem`, `PUT /settings/ai/onprem/{id}`, `DELETE …`, `POST /settings/ai/onprem/{id}/test`. Need `settings.edit`. Host checks follow the connections rules, including dev-only `ALLOW_LOCAL_EGRESS` |
| `GET /cases/{id}` investigation summary           | Adds `models: [{ name, display_name, tier, turns, tokens_in, tokens_out }]`, `decided_by: ModelRef`, `cost_micro_usd` (admin only)                                                                                    |
| `GET /cases/{id}/trace` steps                     | Model steps add `model: ModelRef`, `phase`, `routing: { reason, jev_score, jev_confidence, sufficient, failed_over_from }`                                                                                            |
| `GET /audit/investigations`                       | `model` becomes the deciding model's display name; add `models_count`                                                                                                                                                 |
| `GET /platform/metrics`, `/platform/health`       | Per-model tokens, cost, failovers; Jev calls and unavailability rate                                                                                                                                                  |
| `GET /platform/tenants`, `/platform/tenants/{id}` | `cost_micro_usd` filled for real                                                                                                                                                                                      |
| phase 3                                           | `GET/POST/PUT /platform/models`, `POST /platform/models/{name}/test`, `POST /platform/models/{name}/drain`, `POST /platform/jev/test`. Operator session plus MFA like the other platform routes                       |

Schemas in `apps/api/src/schemas/config.ts`, `settings.ts`, `disputes.ts`, `audit.ts`, `platform.ts`. Then `pnpm openapi:export` and `pnpm --filter web api:generate`.

### `apps/web`

| Surface                                                            | Change                                                                                                                                                                                                                                                                                      |
| ------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `routes/settings.tsx` Model tab                                    | Rewrite as "Where investigations run": two cards. Hosted copy: "trails picks the model for each step. Masked case data is sent to model providers." Keep the confirm dialog on switching to hosted. On-premise card: endpoint form, Test connection, status. No hosted model names anywhere |
| `components/provider-pill.tsx`, `shell/topbar.tsx`                 | Placement only: "Hosted" or "On-premise · `<their model>`". Drop the profile dropdown                                                                                                                                                                                                       |
| `components/decision-card.tsx`                                     | "Decided by Sonnet 4.5 · gathered by Llama 3.3 · Hosted · 12s". With one model: "Investigated by Llama 3.3 · Hosted · 12s"                                                                                                                                                                  |
| `components/trace/trace-step.tsx`                                  | Model steps get a chip (display name plus tier). Expanded details show the phase, Jev's score and confidence, and "failed over from …" when it happened                                                                                                                                     |
| `lib/case-view.ts`, `lib/step-details.ts`                          | Map the new fields                                                                                                                                                                                                                                                                          |
| `routes/audit.tsx`                                                 | Model column shows display name and a "+n" count                                                                                                                                                                                                                                            |
| `routes/platform-health.tsx`, `platform-tenants.tsx`               | Per-model usage table, Jev rate, cost in dollars (new `formatMicroUsd` in `lib/format.ts`)                                                                                                                                                                                                  |
| `routes/platform-models.tsx` (phase 3)                             | Catalogue table and edit form, test button, drain and disable, Jev key status and test                                                                                                                                                                                                      |
| `api/hooks.ts`                                                     | Replace `useProfiles`, `useTestProfile` and the `ai.active_profile` mutation with `useAiSettings`, `useSetPlacement`, on-prem endpoint hooks                                                                                                                                                |
| `lib/icons.ts`                                                     | Add `model.fast`, `model.balanced`, `model.thorough`, `model.failover`; run `pnpm --filter web icons:check` and `icons:build`                                                                                                                                                               |
| `design/product.tsx`, `design/overlays.tsx`, `design/controls.tsx` | Gallery entries for the new pill, the model chip and the placement cards. Check both themes                                                                                                                                                                                                 |
| `mocks/*`                                                          | Only `support-view.test.tsx` still imports the mocks; update its fixture and drop the AI profile handlers                                                                                                                                                                                   |

### Env, deploy, docs

| Item                                            | Change                                                                                                                                                                                                 |
| ----------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `AI_PROFILES`                                   | Replaced by `AI_MODELS` (profile shape plus `display_name`, `intelligence`, `price_in`, `price_out`, `context_tokens`, `parallel_tools`, `status`). Hosted entries only                                |
| `AI_ACTIVE_PROFILE`                             | Replaced by `AI_DEFAULT_PLACEMENT`                                                                                                                                                                     |
| `AI_KEY_<NAME>`                                 | Unchanged meaning, keyed by catalogue `name`                                                                                                                                                           |
| new secrets                                     | `TYPESAFE_API_KEY` (optional; without it routing uses the deterministic fallback), `JEV_MODEL` (default `jev-latest`, pin a version in production), `JEV_BASE_URL` (default `https://api.typesafe.ai`) |
| `env.ts`, `wrangler.jsonc`, `.dev.vars.example` | Follow the above                                                                                                                                                                                       |
| `README.md`                                     | Environment table, setup options, "Running a model on-premise" (now done in Settings), new "Model catalogue and routing" section for operators that names TypeSafe Jev                                 |
| `docs/ARCHITECTURE.md`, `docs/TRAILS.md`        | Models section rewritten around the catalogue and Jev; the permission matrix row "model profile" becomes "placement and on-prem endpoint"; platform row gains "model catalogue and routing"            |
| `docs/BUSINESS-MODEL.md`                        | Cost per case becomes a measured number from `cost_micro_usd`, with the routing saving shown separately                                                                                                |
| `docs/DECISIONS.md`                             | Entries listed in section 6                                                                                                                                                                            |
| `docs/GAPS.md`                                  | C6 closes once failover exists                                                                                                                                                                         |

### Tests

- Unit: `demandFor` (floors, bumps, low-confidence fallback, null answer), `select` (one-model case, `demand_unmet`, context filter), `costOf`, routing state render (no free text, no payload text), Jev client with mocked `fetch` (bad JSON, timeout, key redaction), transcript render (step ids kept, untrusted tags kept), catalogue parsing (bad entries dropped, keys never echoed), `tierOf`.
- Loop with a scripted router and scripted Jev: gather turns go to the cheap model, `sufficient ≥ 0.8` ends gathering, decide turn goes to the strong model and never below intelligence 3; a `ProviderError` fails over and the step records it; a rejected decision raises demand; a hand-off rebuilds the transcript; with one model there is no Jev call and the request sequence matches today's loop test.
- Routes: `/settings/ai` permission and validation, on-prem endpoint host checks, `provider_kind` still present, platform routes refuse workspace sessions.
- The audit grep test (no UPDATE or DELETE on steps) still passes: routing writes only through `appendStep`.
- Web: `case-view.test.ts` for the decision line, trace chip rendering.

## 5. Delivery in phases

**Phase 0, spike (two or three days).** Get TypeSafe API access (early access, console.typesafe.ai) and verify against current docs: rate limits and state size limits, the exact response shape, whether `jev-latest` can be pinned, whether the Worker can reach `api.typesafe.ai` directly or we go through OpenRouter or Vercel AI Gateway. Run the rubric over the 40 seeded cases' stored traces and look at the score distribution and confidence by phase. Verify Cloudflare AI Gateway tool calling for each provider we intend to list. Check whether any target rejects a transcript another model produced. Write the findings into `docs/DECISIONS.md`. If Jev access is not available in time, phase 1 ships with the deterministic fallback only and the Jev client slots in later behind the same interface.

**Phase 1, routing core.** Catalogue from `AI_MODELS`, Jev client, state render, `demandFor`, `select`, router with failover, loop phases and hand-off, model and routing on each step, cost on each step and investigation, `ai.placement`, on-prem endpoint table and settings routes, `provider_kind` from the row. Minimal UI: trace step chip and decision card line. Deploy renderer updated so single-model deploys keep working.

**Phase 2, tenant surface.** Settings tab rewrite, topbar pill, audit list, case file, README and docs. Gallery updated and checked in both themes.

**Phase 3, operator surface.** `platform_models` table seeded from env, platform routes and page, per-model and Jev metrics on health and tenants, drain and disable, rubric version in the catalogue page. Eval report gains the Jev override rate.

## 6. Decisions to record when work starts

| Id    | Decision                                                                                                           | Recommendation                                                                                                    |
| ----- | ------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------- |
| D-119 | Routing granularity: per phase and per turn, never inside a turn                                                   | A model cannot change mid-turn in the chat format                                                                 |
| D-120 | Jev judges demand and sufficiency; code owns floors, bumps, fallback and the pick                                  | The Lyzr and Braintrust write-ups both land here, and it is what rule 6 requires                                  |
| D-121 | Jev is asked a Score over a situational rubric, not a Choice over the catalogue                                    | The rubric survives catalogue changes; a Choice over model names would need rewriting every time a model is added |
| D-122 | The routing state carries structured facts only, never free text or payload text                                   | Jev does not resist injection; the floors bound the damage, the state design removes the vector                   |
| D-123 | Jev is used only for `hosted` placement; `onprem` uses the deterministic fallback                                  | An on-prem tenant chose on-prem to keep case facts in-house; routing must not undo that                           |
| D-124 | Hand-off between models re-renders the transcript as a neutral findings message                                    | On model change only, unless the spike shows every target accepts foreign transcripts                             |
| D-125 | Catalogue in env for phase 1, in D1 for phase 3; model keys and the TypeSafe key always in Worker secrets          | Keys never in D1, even encrypted                                                                                  |
| D-126 | Tenants see display names and tiers on steps; the operator picks display names                                     | An auditor asking what produced a decision needs more than "Hosted"                                               |
| D-127 | Prices in integer micro-dollars; the never-written `cost_minor` counter is dropped                                 | Show dollars on platform pages; a kobo view can be derived later with a rate                                      |
| D-128 | On-prem endpoint is per workspace, encrypted with `SECRETS_MASTER_KEY`, with the connections host rules            | Reuse the connections secret helpers                                                                              |
| D-129 | `agent.max_steps` is the total budget; `agent.decide_turns` is carved out of it; gather ends at `sufficient ≥ 0.8` | Defaults 8, 2 and 0.8; the threshold becomes a config key once we have labelled data to tune it                   |
| D-130 | The rubric is versioned and the version is written to every routed step                                            | A rubric change is a behaviour change and must be visible in the ledger and in replay                             |

## 7. Open questions

1. **Access.** TypeSafe's direct API was early access in September 2026. If we cannot get a key before phase 1, routing ships deterministic and Jev is added behind the same interface.
2. **Should a tenant admin be able to mark a case type "thorough"?** It raises their cost on hosted plans. Suggest yes, as a case type field, since it maps to how they think about case types already.
3. **Hybrid placement.** On-prem for gathering, hosted for deciding, or the reverse. Not in this plan. Placement stays binary.
4. **Other System One uses.** The same Jev adapter could later triage intake (is this case complete enough to investigate), judge decision quality in the eval, or pre-screen for fraud signals as facts for rules. Out of scope here, but the adapter should not be written as routing-only.
5. **Concurrency per model.** On-prem servers handle few parallel requests. `queue/limiter.ts` limits per worker, not per model. Add `max_concurrency` to the catalogue entry later if it bites.
6. **Rubric tuning data.** The eval harness should log Jev's score and the actual outcome per step so that, with a few hundred labelled turns, we can tune the threshold and the score-to-intelligence map, or swap in a small classifier as the Lyzr benchmark suggests.
