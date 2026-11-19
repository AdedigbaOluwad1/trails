# trails: the source of truth

This document says what trails is and what it does, in full. When a question comes up, or the build starts to drift, come back here. If the code and this document disagree, one of them is wrong, and you decide which on purpose and write the decision down in `docs/DECISIONS.md`.

Other documents have narrower jobs:

| Document                    | Job                                                                                  |
| --------------------------- | ------------------------------------------------------------------------------------ |
| `docs/TRAILS.md` (this one) | What trails is, what it does, what it never does, and the rules that hold everywhere |
| `docs/ARCHITECTURE.md`      | How it is built: components, schemas, diagrams, milestones                           |
| `docs/USE-CASES.md`         | The six real businesses the design is tested against, with sources and open facts    |
| `docs/BUSINESS-MODEL.md`    | Who pays, pricing, unit economics, regulatory pressure, risks                        |
| `docs/DECISIONS.md`         | Every deliberate deviation or choice, with a reason                                  |
| `docs/COMPLIANCE.md`        | Data protection roles, lawful basis, automated decisions, transfers, DPIA starter    |
| `CONTRIBUTING.md`           | Branches, commits, pull requests, formatting                                         |

## How to use this document

- **Settling a question.** Search this file. If the answer is here, follow it.
- **Spotting drift.** If a task, a screen or a pull request does something this document says trails never does, stop and raise it with Dara.
- **Changing the document.** Change it in the same pull request as the behaviour, and say why in the description. Do not let the document go stale. A false source of truth is worse than none.
- **Labels.** "Today" means what the code does now. "Target" means what we are building. Where a number is an estimate, it says so.

---

## 1. What trails is

trails is a platform that investigates disputed or failed transactions for a business, using the read APIs the business already has, and produces a decision that is explained, evidenced and recorded in a tamper-evident log.

A business connects its read APIs once. It describes what each one does and what it returns. It defines a **case type**: what a case looks like, which tools an investigator may use, what outcomes are possible, and the rules that decide when a person must look. trails then runs an AI investigator on each case. The investigator calls the business's own tools, cites what it found, and proposes an outcome. Deterministic rules, not the model, decide what happens next. Where an outcome needs something done in the business's world, such as a reversal, trails produces an action that is approved by a person (or, if the business allows, automatically within strict limits) and delivered to the business's own system. Everything that happens is written to a ledger that anyone can verify, including offline.

In one sentence: **trails reads a business's own records, works out what happened, shows its evidence, and makes the decision auditable.**

The product is the contract between a business's API and an investigator. The code does not know what a transaction, a withdrawal or a parcel is. Configuration does.

### What trails is not

- **Not a payment processor and not a ledger of money.** trails never holds funds and never moves them.
- **Not a chatbot.** It does not talk to the customer. It can draft a message to the requester, which a person or the business's own system sends.
- **Not a ticketing or case-management suite.** It has a queue and an owner field, and it connects to the tools that do ticketing by webhook.
- **Not a workflow builder.** There are no arbitrary steps, no scripts, no custom code in tools or rules.
- **Not a model.** It uses models, hosted or on-premise, and is built to work with any that speak the OpenAI chat and tool-calling format.
- **Not a blockchain.** The ledger is hash-linked, signed and anchored outside our system. There is one writer, so there is nothing to reach consensus on. It is tamper-evident, never described as unbreakable.

### Who it is for

| Order | Customer                                                                  | Why they need it                                                                                                         |
| ----- | ------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| 1     | Mid-size fintechs and payment providers (wallets, gateways, card issuers) | Dispute volume has outgrown the support team, regulators attach penalties to slow resolution, and they already have APIs |
| 2     | Microfinance banks and smaller commercial banks                           | The same deadlines, no engineers to spare                                                                                |
| 3     | Large banks                                                               | Cost per case, consistency and audit trail. Long sales cycle, usually on-premise                                         |
| 4     | Other operations-heavy businesses (marketplaces, insurers, logistics)     | The same engine with different case types, later                                                                         |

The first demonstration case is a **failed withdrawal**: the customer was debited, the cash or transfer did not complete, and the business must decide whether to reverse. The generality is the second slide.

### The problem, briefly

When a customer's money leaves an account and does not arrive, someone has to find out why. Today that means a support agent opening several internal systems, copying references between them, and writing a judgement on a deadline. Nigerian regulators attach explicit time limits and penalties to this work (see `docs/research/PUBLIC-SIZING.md` and `docs/BUSINESS-MODEL.md` for the sourced figures: a failed NIP transfer must be reversed within 24 hours of a complaint, and the 2020 card-channel circular sets 24 to 72 hours depending on the channel). trails shortens the investigation, makes the evidence explicit, and leaves a record that a regulator or auditor can check without trusting anyone.

---

## 2. The laws

These hold everywhere. Any feature that breaks one is a bug, not a trade-off.

1. **Tools read, and only read.** Investigation tools can only perform read calls. The gateway has no way to send a write. Anything done in the customer's world is done by their own system or staff, driven by an approved action.
2. **The model proposes. Rules decide.** The model never picks a disposition. It submits a decision with an outcome, a confidence and cited evidence. The rule evaluator and code guardrails choose the disposition.
3. **The model never triggers an action.** Resolution actions run after the disposition, from the executor, with parameters bound from the case record, never from model output.
4. **Evidence or it did not happen.** Every claim cites a step and a path inside a stored response, and a quote when given. A claim that cannot be verified makes the decision invalid and forces review.
5. **Model output and tool output are untrusted.** Free text is wrapped in `<untrusted>` tags in every prompt. It is never treated as an instruction and never reaches a URL, header, query, or action parameter.
6. **Inputs bound to the case cannot be changed by the model.** A lookup is always about this case's customer and this case's transaction, even if a tool result says otherwise.
7. **Money is integer minor units** (`amount_minor`, kobo for naira). Never floats. Format only at the interface edge.
8. **Masked data only.** Tool outputs return masked values (for example `****4821`). Hosted models and logs only ever see masked values. Prompts and tool outputs are not logged to the console in production.
9. **Configuration is data, versioned and immutable.** Tools, case types and rules are rows with immutable versions. Every investigation records the exact versions it used.
10. **The ledger is append-only.** No UPDATE or DELETE on ledger, action or analyst-action tables anywhere in application code. A test greps for it.
11. **Tenants are isolated.** Every query takes a workspace scope from the session, never from the request. A test greps for queries without one.
12. **Operators do not see tenant data.** The platform plane reads aggregate counters only. There is no impersonation. The only way in is a tenant-granted, time-boxed, logged break-glass.
13. **External actions are off until earned.** Auto-resolve and auto-execution are off by default. Shadow mode comes first. Caps and the kill switch cannot be configured away by a rule.
14. **Be honest in the interface.** Drift is amber, a failed verification says so and names the entry, a shadow action is labelled, a support user never receives data they should not see.
15. **Boring infrastructure, one codebase, two shapes.** The same code runs hosted on Cloudflare (Workers, D1, KV, R2, Queues) and self-hosted as a self-contained container in the tenant's network (D-127). A new moving part needs a use case that forces it, in both shapes.
16. **Three of six or it waits.** A feature ships in the kernel only if at least three of the six use cases need it. Otherwise it belongs in a pack or is not built. The first-market scope (D-128) orders which packs we build first; it does not change this rule.
17. **The agent is sealed in self-hosted mode.** The model host has no route outside the tenant network. Only the gateway reaches tenant systems, read-only, through the connection allow-list. Nothing in the self-hosted shape needs the internet to investigate a case (D-127).

---

## 3. Vocabulary

| Term              | Meaning                                                                                                  |
| ----------------- | -------------------------------------------------------------------------------------------------------- |
| Workspace         | One business. The unit of isolation, billing and configuration                                           |
| Platform plane    | The side of trails that runs the service. Used only by `platform_operator`                               |
| Workspace plane   | A tenant's own space. Used by `admin`, `analyst`, `support`                                              |
| Connection        | A base URL, an allowed host and an auth method with an encrypted secret                                  |
| Tool              | One read call on a connection, documented for the model                                                  |
| Tool version      | An immutable snapshot of a tool definition                                                               |
| Case type         | Intake shape, allowed tools, outcomes, rules, SLA, instructions, actions                                 |
| Case type version | An immutable snapshot of a case type                                                                     |
| Case              | One thing to investigate, with intake fields, a deadline and a state                                     |
| Investigation     | One run of the agent on a case, with pinned tool and case type versions                                  |
| Step              | One recorded event in an investigation: a model turn, a tool call, a tool result                         |
| Decision          | The model's proposal: outcome, confidence, summary, evidence, flags, message to requester                |
| Outcome           | One of the case type's possible results, for example `reverse`, `reject`, `escalate`                     |
| Disposition       | What the system does with the decision: `auto_resolve` or `needs_review`, chosen by rules                |
| Rule              | A JSON expression that matches facts and yields a disposition and a reason                               |
| Fact              | A value rules can read: `case.*`, `decision.*`, `evidence.*`, `tool.<name>.<path>`                       |
| Guardrail         | A rule in code that cannot be configured away                                                            |
| Action            | A thing to do after a disposition: internal (escalate, close, note) or external (reversal, refund, hold) |
| Executor          | The code that runs actions through their lifecycle                                                       |
| Shadow mode       | A workspace flag where actions are built and logged but never sent                                       |
| Kill switch       | A workspace control that stops all external actions immediately                                          |
| Ledger            | The hash-linked, signed, anchored record of everything that happens                                      |
| Entry             | One ledger record                                                                                        |
| Block             | A sealed batch of entries with a Merkle root and a signature                                             |
| Anchor            | A signed block head sent outside our system                                                              |
| Proof bundle      | A case's entries, inclusion proofs, block headers, signatures and public keys, verifiable offline        |
| Pack              | A JSON bundle of case type, tools, rules and instructions for a kind of case                             |
| Break glass       | A tenant-granted, time-boxed, read-only grant of case access to a platform operator                      |
| Drift             | A tool response that no longer matches its documented shape                                              |

---

## 4. The system in seven parts

```mermaid
flowchart LR
    subgraph Biz[Business systems]
        A[Their read APIs]
        W[Their backend]
    end
    subgraph T[trails]
        IN[Intake]
        Q[(Queue)]
        AG[Investigator]
        GW[Tool gateway]
        PE[Rules and guardrails]
        EX[Action executor]
        AU[(Ledger)]
        HP[Health prober]
        UI[Dashboard]
        OW[Outbound webhooks]
        DB[(D1)]
    end
    IN --> DB
    IN --> Q
    Q --> AG
    AG <--> GW
    GW --> A
    AG --> PE
    PE --> EX
    EX --> OW
    OW --> W
    W -.->|case or outcome| IN
    AG --> AU
    GW --> AU
    EX --> AU
    HP --> GW
    DB --> UI
```

| Part                 | Job                                                               | It must never                                                           |
| -------------------- | ----------------------------------------------------------------- | ----------------------------------------------------------------------- |
| Intake               | Turn an API call, a provider webhook, a form or a CSV into a case | Accept a case that fails the case type's intake schema                  |
| Investigator         | Run the model with the case's tools until it submits a decision   | Choose a disposition, call an action, or accept an unverifiable claim   |
| Tool gateway         | The only code that talks to a customer API                        | Send a write, accept a model-supplied URL or host, return unmasked data |
| Rules and guardrails | Turn a decision and tool facts into a disposition                 | Change an outcome, or be configured to skip a guardrail                 |
| Action executor      | Run actions through a recorded lifecycle                          | Build parameters from model output, send twice, or send in shadow mode  |
| Health prober        | Keep each tool's status honest                                    | Hide drift                                                              |
| Ledger               | Record everything as signed, linked, anchored entries             | Allow an update or delete                                               |
| Outbound webhooks    | Tell the business what was decided and what action is approved    | Deliver without a signature or without an event id                      |

---

## 5. A case from start to finish

This is the whole story. Every later section expands one step.

1. **A case arrives.** Through `POST /v1/cases` with an API key and an idempotency key, through a provider webhook mapped by paths, through a dashboard form, or through a CSV import. The body is validated against the case type's intake schema. The case gets a deadline from the case type's SLA. A ledger entry records it.
2. **It is queued.** A job goes onto the queue. The case is `queued`.
3. **Required tools are checked.** If a required tool is red, the case waits in `waiting_on_tool` and retries. If an optional tool is red, the investigation goes ahead, the gap is written into the trace, and confidence is capped.
4. **The investigation starts.** It pins the case type version and each tool version. The prompt is composed (section 8). The case is `investigating`.
5. **The model calls tools.** Each call goes through the gateway (section 7). Inputs marked as bound come from the case. The result comes back masked, shaped, wrapped as untrusted. Each call and result is a ledger entry with hashes of the full input and output.
6. **The model submits a decision.** `submit_decision` carries the outcome (an enum of the case type's outcomes), confidence, a summary, evidence citations, flags and a message to the requester. It is validated with Zod. Evidence is checked against the stored responses.
7. **Rules decide the disposition.** The evaluator runs the case type's rules in order, first match wins, over the facts. Code guardrails run first and cannot be bypassed. The result is `auto_resolve` or `needs_review`, with a reason code.
8. **Actions are created.** For the outcome, the case type lists actions. Each becomes a row in `proposed`, with parameters bound from the case record and tool facts.
9. **A person or the system moves it forward.**
   - Internal actions (escalate, close, note, assign) run automatically.
   - External actions wait for an analyst's approval unless the workspace has enabled auto-execution for that action and the amount and confidence are inside the caps.
   - In shadow mode the payload is built and recorded and nothing is sent.
10. **The action is delivered.** A signed webhook goes to the business's endpoint with the action id as the idempotency key. The business's own system performs the reversal or refund.
11. **The result is confirmed by reading.** A declared read tool checks that the business's system now shows the change. Only then is the action `confirmed` and the case closed. If confirmation does not arrive before the deadline, the case goes to `needs_review` with the action still open.
12. **The result is announced.** Outbound events tell the business what was decided (`case.decided`, `case.resolved` and so on).
13. **The ledger seals.** Entries are batched into a block with a Merkle root, signed, and the head is sent to the anchors.
14. **Anyone can verify.** The dashboard shows verification status. An auditor can download a proof bundle and check it offline.

### Case states

Proposed in the schema task (C02). If the schema differs, update this section.

```mermaid
stateDiagram-v2
    [*] --> queued
    queued --> waiting_on_tool: required tool red
    waiting_on_tool --> queued: tool recovers
    queued --> investigating
    investigating --> needs_review: guardrail or rule
    investigating --> awaiting_action: disposition set, action open
    needs_review --> awaiting_action: analyst decides
    needs_review --> escalated: analyst escalates
    awaiting_action --> resolved: action confirmed
    awaiting_action --> needs_review: action failed or unconfirmed
    investigating --> failed: provider or system failure after retries
    failed --> queued: retry
    resolved --> [*]
    escalated --> [*]
```

A resolved case records how it was resolved (automatically or by an analyst), by whom, and why.

---

## 6. The data model

`workspace_id` is on every row that belongs to a business. Identifiers are prefixed strings. Timestamps are epoch milliseconds set by the server. Money is integer minor units.

| Table                                     | Holds                                                                                   |
| ----------------------------------------- | --------------------------------------------------------------------------------------- |
| `workspaces`                              | One per business: name, plan, region, status (`active`, `suspended`), safety flags      |
| `members`                                 | Staff in a workspace: role, status, MFA state                                           |
| `api_keys`                                | Hashed keys scoped to a workspace, shown once                                           |
| `connections`                             | Host allow-list, auth type, encrypted secret                                            |
| `tools`, `tool_versions`                  | Tool definitions. Versions are immutable. `tools` points at the current one             |
| `tool_health`, `tool_checks`              | Current state and a bounded history                                                     |
| `case_types`, `case_type_versions`        | Immutable versions of intake schema, tools, outcomes, rules, actions, instructions, SLA |
| `cases`                                   | Intake fields as JSON, deadline, state                                                  |
| `investigations`                          | Pinned versions, model profile, decision, disposition, evidence validity                |
| `ledger_entries`                          | The append-only record of everything (section 12). Replaces `agent_steps`               |
| `ledger_blocks`                           | Sealed batches: Merkle root, previous block hash, signature                             |
| `ledger_anchors`                          | Each head sent outside: webhook, write-once storage, public timestamp                   |
| `actions`, `action_events`                | Actions and their state changes. State changes are new rows                             |
| `analyst_actions`                         | A read view over analyst entries on the ledger                                          |
| `webhook_endpoints`, `webhook_deliveries` | Outbound, signed, retried                                                               |
| `break_glass_grants`                      | Time-boxed access grants for operators, named cases only                                |
| `platform_counters`                       | Aggregate counters for the platform plane. No content                                   |
| `config`                                  | Per-workspace key-value settings                                                        |

The bank tables (customers, merchants, devices, transactions, ledger, settlements) are not part of the core. They become the data behind a **demo business**, served by a demo API inside the Worker. The eight current in-process tools become eight tool definitions in the `failed-withdrawal` pack that call it.

### Today versus target

| Today                                                                   | Target                                                                                     |
| ----------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| One bank's disputes, eight hard-coded tools, a fixed policy             | Any business's cases, tools as data, rules as data                                         |
| Per-investigation hash chain, hash omits timestamp and investigation id | Per-case and per-workspace chains over the full entry, with blocks, signatures and anchors |
| Roles `admin`, `analyst`, `viewer`                                      | `platform_operator`, `admin`, `analyst`, `support`                                         |
| No resolution actions, decisions stop at a disposition                  | Action lifecycle with approval, shadow mode, caps and confirmation                         |
| Single workspace                                                        | Multi-workspace, isolated by scope                                                         |

---

## 7. Tools and the gateway

### What a tool is

A read-only HTTP call with a documented response, written once by the person who knows the API.

```json
{
  "name": "get_transaction",
  "description": "Look up one payment by reference. Use it first, to confirm whether the money moved and what state the payment is in.",
  "connection": "paystack",
  "request": { "method": "GET", "path": "/transaction/verify/{reference}" },
  "inputs": { "reference": { "type": "string", "bind": "case.reference" } },
  "response": {
    "example": { "status": true, "data": { "status": "success", "amount": 250000 } },
    "fields": [
      {
        "path": "data.status",
        "meaning": "success, failed or abandoned",
        "enum": ["success", "failed", "abandoned"]
      },
      { "path": "data.amount", "meaning": "Amount in minor units", "kind": "money_minor" },
      { "path": "data.customer.email", "meaning": "Payer email", "mask": "email" }
    ],
    "max_bytes": 65536,
    "cache_seconds": 30
  },
  "limits": { "timeout_ms": 8000, "per_minute": 60 },
  "health": { "probe_input": { "reference": "probe_ref_001" }, "interval_seconds": 300 }
}
```

The shape is illustrative. Verify any real provider's endpoint and fields against its current documentation before building a pack.

### What the model sees

The gateway generates the model's function definition from the document. Nobody writes prompt text per tool.

- The name and description as written.
- A parameter schema with only the inputs the model may supply.
- A compact "Returns" section from `response.fields`, plus one truncated example, capped by a token budget.

Inputs marked `bind` are filled from the case and the model cannot change them.

### The gateway pipeline

Every call, in order:

1. Validate arguments against the input schema. Free-text arguments need a pattern or an enum.
2. Resolve the URL from the template. The model never supplies a URL, header or host.
3. Check egress. Host in the connection's allow-list, re-checked at call time. Hosted: HTTPS on port 443 only, private ranges refused. Sealed (`TRAILS_MODE=sealed`, D-135): only hosts inside the tenant network (private addresses and single-label service names, http allowed) or named in `SEALED_ALLOWED_HOSTS`; metadata, link-local and multicast addresses never.
4. Attach credentials from the secret store. Never logged, never returned after saving, never in a prompt.
5. Call with a timeout, bounded retry on idempotent failures, and a circuit breaker per tool.
6. Enforce the size cap, then parse.
7. Validate against the documented shape. A mismatch is drift: recorded and reported to the model, never silently accepted.
8. Hash the full response, then apply masks. The hash covers the full value, and masked values are all the model and logs see.
9. Store the masked (and, if large, truncated) response in the step, wrap it as untrusted, and append the ledger entry with `input_hash`, `output_hash` and `tool_version_id`.

Auth is a short plugin list: bearer, header key, basic, OAuth2 client credentials, and a signer interface for request signing. A new style is a new plugin, not a schema change.

### Authoring

Creating a tool takes minutes. Paste a cURL or point at an OpenAPI operation, run it once with a sample input, and the gateway captures the response, infers a shape and shows the fields for the author to describe and mask. The result is shown before saving. The manual form always works. cURL import is a convenience and the first thing cut under time pressure.

### Health

Each tool is green, amber or red.

| State   | Meaning                                                                                                                                                             |
| ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Unknown | Not yet probed                                                                                                                                                      |
| Green   | Probes pass, shape matches, latency normal                                                                                                                          |
| Amber   | The call worked but the response no longer matches the documented shape, or latency crossed the threshold. This is the failure that quietly corrupts investigations |
| Red     | Three failures in a row                                                                                                                                             |

Transitions: Unknown to Green on the first pass. Green to Amber on drift or slowness. Green or Amber to Red after three failures in a row. Red to Amber on the first pass, Amber or Red to Green after three passes in a row.

- **Active probes.** A cron trigger enqueues probes for due tools (default every five minutes) using the tool's `probe_input`.
- **Passive signal.** Real investigation calls feed the same counters.
- **Bounded storage.** State changes, hourly rollups and the last 100 raw checks per tool.
- **Notifications** go out on state change by webhook or email.
- **Gating.** A required tool that is red holds the case in `waiting_on_tool`. An optional tool that is red lets the investigation go ahead with the gap in the trace and confidence capped.

---

## 8. The investigation

### Prompt composition

Assembled, not written per business:

1. **Platform preamble.** Fixed and snapshot tested: untrusted-content rules, citation rules, "never guess", confidence caps when data is missing.
2. **Case type instructions.** A short paragraph from the business on what a good investigation looks like.
3. **The tool catalogue**, generated from the tool definitions.
4. **The case facts**, wrapped as untrusted.

Free text (customer notes, merchant names, counterparty names, tool output) is always inside `<untrusted>` tags and is never treated as an instruction.

### The loop

The loop takes its tools, instructions and decision schema from the case type version. It has a token budget, a step cap and a forced final call so that it always ends in a decision or a recorded failure. It is tested with a scripted fake provider before it ever touches a real model.

### The decision

`submit_decision` is generated per case type, so the outcome is an enum of that type's outcomes.

```json
{
  "outcome": "reverse",
  "confidence": 0.94,
  "summary": "Debit succeeded, dispense failed, settlement never completed.",
  "evidence": [
    { "step_id": "S2", "path": "data.status", "quote": "failed", "supports": "dispense failed" },
    { "step_id": "S3", "path": "data.settled", "quote": "false", "supports": "no settlement" }
  ],
  "flags": ["none"],
  "message_to_requester": "..."
}
```

Validated with Zod. Text-encoded fields from weaker models are accepted and normalised. Evidence validation requires that the step exists, the path exists in the stored response, and, when a quote is given, that it matches. One unverifiable claim makes the evidence invalid and forces review.

### Models

The AI layer is provider-agnostic: any OpenAI-compatible chat endpoint with tool calling. Provider-specific code lives only in `apps/api/src/ai/`. Model names are never hardcoded. Models come from named **profiles** in configuration, each with a kind (`hosted` or `onprem`), base URL, model, optional extra body and timeout. Hosted models go through Cloudflare AI Gateway. On-premise models run behind Ollama or vLLM, reached directly or through a tunnel. The active profile can be switched in Settings, and the connection can be tested there.

---

## 9. Rules, dispositions and guardrails

### Rules

Rules are data, edited in the dashboard, evaluated in order, first match wins. The expression language is a small tree with no scripting: `all`, `any`, `not`, and comparisons (`eq`, `neq`, `gt`, `gte`, `lt`, `lte`, `in`).

```json
{
  "id": "auto_reverse_small_confident",
  "when": {
    "all": [
      { "fact": "decision.outcome", "eq": "reverse" },
      { "fact": "decision.confidence", "gte": 0.9 },
      { "fact": "case.amount_minor", "lte": 5000000 },
      { "fact": "evidence.count", "gte": 2 }
    ]
  },
  "then": { "disposition": "auto_resolve", "reason": "routine_reversal" }
}
```

Facts come from four places: `case.*`, `decision.*`, `evidence.*` and `tool.<name>.<path>`. The last lets a rule check the data directly instead of trusting the model's summary. A case type's default, when nothing matches, is `needs_review` with reason `no_rule_matched`. Rules choose a disposition only. They never see secrets and never change an outcome.

### Guardrails

In code, cannot be configured away:

- Invalid evidence means `needs_review`.
- An outcome not marked `auto_eligible` means `needs_review`.
- An adverse outcome, one that goes against the customer, means `needs_review` with the reason `adverse_requires_human`, even when it is auto-eligible and a rule says `auto_resolve`. Every outcome carries an `adverse` flag; unset counts as adverse (D-129). trails never rejects a customer on its own.
- A sensitive hold never reaches the customer (D-130). A case type can name the tool facts that mark one in `sensitive_when`, for example `tool.get_user_holds.data.latest_reason_class eq compliance`. A matching case goes to `needs_review` with the reason `compliance_review`, is flagged `sensitive` and lands in the `compliance` queue. Anyone without `cases.view_sensitive` sees only a neutral status on every surface: the support and case views, the case list, the overview, insights, the trace, actions and approvals, the proof bundle, and every outbound webhook for that case.
- A workspace in `recommend_only` or `shadow` mode never auto-resolves or sends.
- A red required tool means no decision.

### Simulator and replay

Before a rule change or a model or prompt change goes live, replay it over past investigations and show which dispositions would flip. Stored masked tool responses mean this makes no customer API calls. Replay generalises `pnpm eval` into a per-case-type golden set. Retention of stored responses is a customer decision. A customer who keeps none loses replay.

---

## 10. Resolution actions

Investigation and resolution are two separate mechanisms. The model investigates. The system resolves.

### Three kinds of capability

| Kind            | Examples                                           | Triggered by                        | Approval                    |
| --------------- | -------------------------------------------------- | ----------------------------------- | --------------------------- |
| Read tool       | status lookup, ledger, settlement, switch response | the model, freely                   | none                        |
| Internal action | escalate, reject, close, assign, add note          | the executor, after the disposition | none by default             |
| Inquiry         | ask another bank or provider a fixed question      | the executor, after the disposition | always a person (D-141)     |
| External action | reversal, refund, hold funds, block card           | the executor, after the disposition | analyst approval by default |

### Action definitions

Actions are data and belong to a case type outcome.

```json
{
  "key": "reverse_withdrawal",
  "kind": "external",
  "on_outcome": "reverse",
  "delivery": { "type": "webhook", "endpoint": "ledger_reversal" },
  "params": {
    "transaction_ref": { "from": "case.transaction_ref" },
    "amount_minor": { "from": "case.amount_minor" },
    "reason_code": { "const": "FAILED_DISPENSE" },
    "idempotency_key": { "from": "action.id" }
  },
  "requires_approval": true,
  "confirm_with": { "tool": "get_ledger_entry", "expect": { "path": "data.reversed", "eq": true } },
  "max_amount_minor": 5000000
}
```

Parameters bind only from `case.*`, `tool.<name>.<path>`, constants and the action's own id. There is no binding from `decision.*` for money or account fields. The model contributes only which outcome was proposed, and a rule has already accepted or rejected it.

### Lifecycle

```
proposed -> awaiting_approval -> approved -> sent -> confirmed
                 |                              |
                 +-> rejected                   +-> failed -> retrying -> failed_final
```

Plus `shadow` for recorded-but-not-sent. Every transition is a new `action_events` row and a ledger entry that carries the hash of the exact payload.

### Safety controls

- **Idempotency.** The action id is the idempotency key. A retry can never send twice. A second action for the same case and key is refused.
- **Caps.** `max_amount_minor` per action, a per-workspace daily total, and a per-workspace count limit. Hitting a cap forces approval and cannot be turned off by a rule.
- **Shadow mode.** The executor builds the full payload, writes the ledger entries, marks the action `shadow` and sends nothing. This is the pilot configuration. Its output is the evidence a customer needs before trusting auto-execution.
- **Kill switch.** Stops all external actions at once. In-flight approvals stay queued.
- **Delivery.** Signed webhooks first. The customer's own system performs the change, so trails holds no write credentials to a ledger. Direct API delivery is a later option on the same executor and the same bound parameters.
- **Guardrails in code.** No external action without a confirmed valid decision, with a red required tool, in `recommend_only` or `shadow` mode, or above its cap without approval.
- **Confirmation.** The case closes only when a read tool confirms the change. If a system cannot be read back, the action stops at `sent` and the case type says so. The dashboard shows those cases as unconfirmed, not closed.

### Turning it on

Auto-resolve and auto-execution are off for every case type. A workspace turns them on per action. The dashboard shows the simulator's agreement rate and the shadow log first. If the workspace has more than one admin, one proposes and a different one confirms.

---

## 11. Roles and the two planes

Four roles in two planes. A platform operator is never a member of a workspace, and no workspace role can reach the platform plane.

| Role                | Plane     | Who                                | Purpose                                                                          |
| ------------------- | --------- | ---------------------------------- | -------------------------------------------------------------------------------- |
| `platform_operator` | Platform  | Our team                           | Run the service, onboard tenants, watch health and usage. Cannot see tenant data |
| `admin`             | Workspace | Tenant owner or head of operations | Configure everything: tools, case types, rules, members, keys, safety switches   |
| `analyst`           | Workspace | The tenant's dispute team          | Work cases: review evidence, approve or reject actions, override decisions       |
| `support`           | Workspace | The tenant's customer support      | See case status and outcomes to answer customers. No evidence, no decisions      |

### What each can do

| Capability                                                | Platform operator | Admin         | Analyst       | Support                |
| --------------------------------------------------------- | ----------------- | ------------- | ------------- | ---------------------- |
| System health, queue depth, error rates                   | Yes               | No            | No            | No                     |
| Aggregate metrics per tenant, no content                  | Yes               | Own workspace | Own workspace | No                     |
| Create or suspend a workspace, invite its first admin     | Yes               | No            | No            | No                     |
| View case contents, evidence, tool responses, trace       | No                | Yes           | Yes           | No                     |
| View case status, deadline, outcome, message to requester | No                | Yes           | Yes           | Yes                    |
| Create a case, add a staff note                           | No                | Yes           | Yes           | Yes                    |
| Approve or reject an external action, override a decision | No                | No by default | Yes           | No                     |
| Escalate                                                  | No                | Yes           | Yes           | Request only           |
| Create and edit tools, connections, secrets               | No                | Yes           | No            | No                     |
| Edit and publish case types and rules                     | No                | Yes           | No            | No                     |
| Run the simulator                                         | No                | Yes           | Read results  | No                     |
| Auto-resolve, auto-execution, shadow mode, kill switch    | No                | Yes           | No            | No                     |
| Manage members, API keys, webhooks, model profile         | No                | Yes           | No            | No                     |
| View the ledger, verify, download a proof bundle          | No                | Yes           | Yes           | Own cases, status only |
| View the access log                                       | No                | Yes           | No            | No                     |

Roles are fixed bundles of permissions. Code checks permissions, never role names. A fifth role, such as a read-only `auditor` for a regulator, would be a new bundle and nothing else.

### The platform plane

- Separate sign-in, separate routes, separate session type. MFA required.
- Handlers read aggregate counters only: cases opened, investigations, tokens, cost, queue depth, error counts, latency percentiles, tool health counts by colour. A test greps platform code for case, step, ledger and tool-response tables.
- No impersonation. An operator has no way to create a workspace session.
- Small numbers are bucketed so aggregates do not leak individual cases.
- Onboarding: the operator creates the workspace and invites the first admin by email. The admin sets their own credentials.
- Suspension blocks sign-in, new investigations and actions. It deletes nothing and writes a ledger entry the tenant can see.
- Break glass: the tenant admin grants named cases, read-only, time-boxed. The grant and each read go to the tenant's ledger and access log with the operator's identity. There is no other route to tenant data.
- Operator actions go to a platform ledger the team cannot edit. Tenant-affecting actions also appear on the tenant's ledger.

### The workspace plane

- **Admin** owns configuration and safety, and by default does not approve actions, so the person who writes the rules is not the person who approves their output. A workspace may grant an admin the analyst permissions explicitly, and that is logged.
- **Analyst** owns decisions. They see the trace and evidence, read masked values, approve or reject actions, and override a decision with a required reason.
- **Support** owns the conversation with the customer. Their case response is a different, smaller shape, so the browser never receives evidence it should not show.
- **Reveal** of masked values is a separate permission, needs a reason, and is logged.
- Guards that stay: no self role change, the last active admin cannot be removed or suspended. Every change is a ledger entry.

---

## 12. The ledger

The audit log is a ledger: tamper-evident, linked across cases, signed, and anchored outside our own database. It is not a blockchain.

**What it can and cannot claim.** A hash chain alone shows an edit only to someone who holds an unedited copy. Whoever controls the database can rewrite every row and recompute every hash. The anchors close that gap. Once a head has left the system, a rewrite also needs the signing key and every external copy. The product says "tamper-evident, with external anchors". It never says "unbreakable".

### Layers

| Layer     | Chain                                       | Linked by                                             |
| --------- | ------------------------------------------- | ----------------------------------------------------- |
| Entry     | One chain per case                          | `prev_hash` of the previous entry in the same case    |
| Workspace | One chain of entries across all cases       | `ws_prev_hash` of the previous entry in the workspace |
| Block     | A sealed batch of workspace entries         | Previous block hash plus the Merkle root of the batch |
| Anchor    | A signed block head sent outside the system | The block hash                                        |

Every entry sits on two chains. Deleting a whole case, adding one afterwards, or moving a step to another case breaks the workspace chain.

### Entry

```json
{
  "workspace_id": "ws_01",
  "case_id": "cas_01",
  "investigation_id": "inv_01",
  "seq": 4,
  "ws_seq": 18204,
  "kind": "tool_result",
  "tool": "get_settlement",
  "tool_version_id": "tv_07",
  "created_at": 1767225600000,
  "input_hash": "...",
  "output_hash": "...",
  "payload_hash": "...",
  "prev_hash": "...",
  "ws_prev_hash": "...",
  "hash": "..."
}
```

- `hash` is SHA-256 over a fixed, versioned encoding of every field above it, using canonical JSON with sorted keys. The encoding version is part of the input.
- The hash covers workspace, case, investigation, seq, timestamp, kind and tool version. (Today's hash omits timestamp and investigation, which lets either be edited undetected. That changes.)
- `input_hash`, `output_hash` and `payload_hash` commit to the **full** values. Truncating or masking the stored copy never weakens the proof, because the hash is taken before the value is shortened.
- Timestamps come from the server. An entry whose timestamp goes backwards is rejected.
- Entry kinds cover investigation steps, decisions, dispositions, action transitions, analyst actions, configuration changes (tool and case type versions), access events, break-glass grants and reads, suspensions, and anchor attempts.

### Blocks, signing, anchoring

- A block seals when N entries have accumulated or T seconds have passed, whichever comes first. An empty period seals nothing.
- `block.hash` is SHA-256 over the canonical JSON of the encoding version, `workspace_id`, `block_no`, `prev_block_hash`, `first_ws_seq`, `last_ws_seq`, `merkle_root` and `sealed_at`, encoded the same way as an entry.
- The Merkle tree uses domain-separated leaf and node hashing. Any entry can be proven part of a sealed block with sibling hashes, without revealing other cases.
- Each block is signed with Ed25519, which the Workers runtime supports (checked in task C01). The private key is a Worker secret, or customer-held for Enterprise workspaces. Key rotation writes a key record that announces the new key and is signed by the old one, and a ledger entry that carries it. A block is accepted only from the key that was current when it was sealed.
- Anchors, cheapest to strongest: a **customer webhook** (`ledger.sealed`, the main anchor), **write-once storage** where R2 retention or object lock allows, and an optional **public timestamp**. Each anchor attempt is itself an entry.

### Verification

- `GET /v1/ledger/verify` walks both chains over a range, recomputes hashes, checks Merkle roots and signatures, and compares block hashes with the recorded anchors. It returns the first break and the reason.
- `GET /v1/cases/{id}/proof` returns a bundle: entries, inclusion proofs, block headers, signatures and public keys. No secrets.
- An **offline verifier** script, with no network access and no dependency on our service, checks a bundle end to end. A bank's auditor or a regulator can run it themselves. Trust comes from checking, not from our word.
- Verification runs on a schedule. A break raises an alert and an access-log entry, and the Audit screen stops showing the affected cases as clean.

### Code rules

- All ledger and action tables are append-only. A test greps for UPDATE and DELETE.
- Only the ledger module creates entries and hashes. Callers pass facts.
- Appends for one workspace are serialised through one point (a Durable Object per workspace if C01 confirms it, otherwise a unique constraint on `(workspace_id, ws_seq)` with retry).
- Hashing, canonical encoding, Merkle building, proof checking and signing are pure functions with known-answer vectors and bit-flip tests.

---

## 13. Intake and outcomes

**In**

- `POST /v1/cases` with an API key and an idempotency key. The body is validated against the case type's intake schema. Repeating the call with the same key creates one case.
- A mapped provider webhook: an inbound endpoint takes a provider's own payload (for example a gateway's dispute event) and maps fields to the intake schema by path. No code.
- A dashboard form generated from the intake schema, and CSV import for backlogs.

**Out**

Signed with HMAC, retried through the queue, at-least-once with an event id: `case.decided`, `case.escalated`, `case.resolved`, `action.proposed`, `action.approved`, `action.sent`, `ledger.sealed`. The business's system performs any reversal or refund, driven by an approved action.

**Public API sketch**

```
POST   /v1/cases                      create a case (API key, idempotency key)
GET    /v1/cases/{id}                 state, decision, disposition, trace link
POST   /v1/intake/{endpoint_id}       provider webhook with mapping
GET    /v1/tools                      list with health
POST   /v1/tools/{id}/test            run once with a sample input
POST   /v1/case-types/{id}/simulate   replay rules over past investigations
POST   /v1/webhooks                   register an outbound endpoint
GET    /v1/ledger/verify              verify a range
GET    /v1/cases/{id}/proof           proof bundle
```

The dashboard uses the same API with sessions. Schemas are Zod in `apps/api/src/schemas`, the web client is generated by Orval from the exported OpenAPI, and nobody writes an API type by hand.

---

## 14. Packs

A pack is a JSON bundle: a case type, tool definitions with sample responses, rules and instructions. Importing one creates the rows. A pack is not code and not a plugin, so onboarding a business is mostly choosing a pack and adding credentials. Packs live as files in the repo and are reviewed like any change.

First packs: `failed-withdrawal` (the demo, the current eight tools), `payment-not-credited`, `chargeback-response`, `onchain-deposit` and `onchain-withdrawal` (D-132), `ledger-transfer` (D-139), `issued-card-dispute` (D-140), and later `withdrawal-delayed`.

---

## 15. Security, privacy and tenancy

- **Isolation.** One D1 database with `workspace_id` on every row. Repositories take a scope object from the session. A grep test fails on unscoped queries. A large workspace can later move to its own database because scope is already a parameter.
- **Secrets.** AES-GCM with a per-workspace key derived from a master secret held as a Worker secret. Write-only through the API.
- **SSRF.** The model never supplies a destination. Hosts come from the allow-list and are checked against private ranges at call time.
- **Private APIs.** Banks will not expose internal APIs to the internet. Self-hosted, trails sits on the tenant network and reaches them directly through the allow-list. Hosted, the route is a Cloudflare Tunnel; verify the current options in Cloudflare's documentation before committing to a design.
- **Prompt injection.** Tool output is untrusted and wrapped. Bound inputs mean a hostile record cannot redirect a lookup to another person's data.
- **PII.** Masked on ingestion per field. Models only see masked values. Self-hosted, case data and the model both stay in the tenant network. Hosted workspaces that cannot send data to a model provider use the on-premise model profile.
- **Data protection.** Nigeria's data protection law and the 2025 implementation guidance regulate cross-border transfer. Sources describe an adequacy decision, an approved transfer instrument, or another lawful basis such as consent or contractual necessity. Commentary notes gaps in how instruments are issued, and one source says the United States is not recognised as adequate. Offer in-country or on-premise inference, mask before any model, and get legal review before signing a customer. Read the Act itself, not our summary.
- **Cost control.** Token budget per investigation, step cap, per-workspace monthly limits, and a response cache for identical tool calls.
- **Logging.** No prompts or tool outputs in production console logs.
- **Authentication.** Hosted, Cloudflare Access verifies identity at the edge (signature, audience, issuer, expiry) and the member list decides who gets in and what they can do. Self-hosted, staff sign in through the tenant's own identity provider over OIDC and reach the dashboard through the tenant's VPN or zero-trust gateway (planned, G11 in `docs/GRAND.md`). MFA for platform operators and admins. Short sessions for operators.

### Two deployment shapes

Decided in D-127. The same code serves both.

| Shape       | Who runs it | Where it runs                                                                             | For                                    | Status                                                                                                                          |
| ----------- | ----------- | ----------------------------------------------------------------------------------------- | -------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| Hosted      | Us          | Cloudflare Workers, D1, KV, R2, Queues. Model hosted, or on-premise reached over a tunnel | Unregulated and smaller tenants, demos | Today                                                                                                                           |
| Self-hosted | The tenant  | Containers in the tenant's network: trails, the model server, its identity provider       | Regulated tenants (the default)        | Planned. Pilot runtime is `workerd` and Miniflare in one container, single node (G06 to G11). A managed-database build is later |

In the self-hosted shape the agent is sealed (law 17): the model sits on a network with no route out, and only the gateway reaches the tenant's systems, read-only, to allow-listed hosts. A single-tenant deployment is a workspace count of one in either shape.

### First-market scope

Decided in D-128. trails is sold first for disputes where the operator already holds the evidence: transfers on its own ledger, cards it issues, and on-chain deposits and withdrawals to and from its own addresses. Then payment processors with APIs, then other banks. A dispute that needs another party's answer becomes a tracked inquiry for a person (G19); trails never claims to decide it on its own.

---

## 16. The dashboard

| Area             | Shows                                                                                                                  |
| ---------------- | ---------------------------------------------------------------------------------------------------------------------- |
| Overview         | Cases by state, deadlines at risk, tool health summary, auto-resolve rate                                              |
| Cases            | Queue with filters and deadline rings. Case detail with trace, evidence, decision, actions and states                  |
| Approvals        | Pending external actions with the exact payload, amount, evidence summary, approve and reject, shadow actions labelled |
| Tools            | List with status dots and latency. Detail with definition, sample, drift, probe history and a Try it panel             |
| Case types       | Intake schema, tool picker, outcomes, rules editor, simulator                                                          |
| Connections      | Hosts, auth, secret rotation                                                                                           |
| Audit / Ledger   | Verification status, last sealed block, last anchor of each kind, proof download, analyst actions, access log          |
| Settings         | Model profiles, members, API keys, webhooks, safety switches                                                           |
| Platform console | System health, queue depth, tenant list with usage counts, onboarding, suspend and restore. No tenant content anywhere |

Rules for every screen: design tokens only, loading, empty and error states, full keyboard access, icons only through the `AppIcon` wrapper and the semantic icon keys, types only from the generated client. The `support` view contains no evidence in the response or the DOM.

---

## 17. Money, time, identity

- Money is integer minor units in `amount_minor`. Never floats. `formatNaira` at the interface edge only.
- Timestamps are epoch milliseconds, set by the server.
- Identifiers are prefixed strings. Prefixes are defined once in shared constants.
- Percentages and confidence are numbers between 0 and 1 in the API.

---

## 18. Stack and conventions

- **API:** Hono with `@hono/zod-openapi` on Cloudflare Workers, TypeScript strict. Self-hosted, the same Worker runs on `workerd` in a container (D-127).
- **Data:** D1 via Drizzle, R2 for case files, KV for config cache, Queues for jobs and probes.
- **AI:** provider-agnostic layer in `apps/api/src/ai/`.
- **Web:** React Router in SPA mode, TanStack Query and Table, Orval client, Tailwind v4, shadcn/ui, Hugeicons through Iconify only via `AppIcon`.
- **Tooling:** pnpm workspaces, Turborepo, Vitest, ESLint, Prettier, Wrangler.
- **Tests:** pure logic (policy, hashing, Merkle, canonical encoding, money, evidence validation, the provider adapter with mocked `fetch`, the executor state machine) has unit tests. The agent loop is tested with a scripted fake provider. Grep tests enforce append-only, scope and platform-plane rules.
- **Process:** see `CONTRIBUTING.md`.

---

## 19. Business model in brief

Full detail and sources in `docs/BUSINESS-MODEL.md`. Everything marked as an assumption there is an assumption until a pilot measures it.

- **Buyers:** fintechs and payment providers first, then microfinance and smaller banks, then large banks.
- **Why they pay:** regulators attach deadlines and penalties to slow complaint handling. The product shortens investigation, makes evidence explicit, and leaves a record an auditor can verify.
- **Pricing hypothesis:** a platform fee plus a per-investigated-case charge, benchmarked against per-outcome pricing elsewhere (Intercom Fin is reported at $0.99 per outcome). All numbers are placeholders.
- **Pilot:** shadow mode, read-only credentials, 30 days, measuring agreement with analysts, time saved and breaches avoided.
- **Honesty about the regulatory facts:** two different circulars, both as reported by the press. For failed NIP transfers, a 2018 CBN circular fines a bank ₦10,000 per item not reversed within 24 hours of a complaint. For card channels, the May 2020 circular PSM/DIR/CON/CWO/O7/127 (effective 8 June 2020) sets 24 hours for a manual on-us ATM reversal, 48 hours for not-on-us ATM, and, for POS and web, 72 hours in the report that quotes the CBN and 48 hours in others; we have not opened the circular itself. The 2025 ATM guidelines are a draft. A reported ₦100,000-per-day fine after 72 hours has not been checked against a primary text. Do not put any of these in a pitch without checking the source.

---

## 20. Not building, and open questions

### Not building

- Direct write calls into customer systems from the model, or with parameters from model output. Webhook-delivered, approved actions are in scope.
- A workflow or automation builder.
- Custom code execution or scripts in tools or rules.
- Retrieval over documents. A knowledge base is just another read tool.
- Ticketing, chat or email handling. Webhooks connect to those.
- Model training or fine-tuning.
- Case assignment beyond a simple queue and an owner field.
- A real blockchain, consensus, tokens, or any claim that the ledger is unbreakable.

### Open questions

Resolve these on purpose and record the answer in `docs/DECISIONS.md`.

1. **Runtime for a bank that wants everything in its own network.** Resolved: a requirement for regulated tenants, self-hosted by default (D-127).
2. **Pricing unit.** Per case, per investigation or per workspace. Decide before billing metering ships.
3. **Replay retention.** How long masked responses are kept, and what happens to customers who keep none.
4. **Approving admins.** Whether any workspace should let admins approve actions by default.
5. **Whether to sell to banks at all in year one.**
6. **On-premise as a product tier or a services project.** Resolved: a product shape, the default for regulated tenants (D-127). Setup is a one-off fee; the runtime is the product.
7. **Whether the product name and branding stay as they are once the first customer is known.**
8. **Which regulatory figures survive a primary-source check.**

### Platform checks still to confirm (task C01)

Ed25519 in Workers Web Crypto, Durable Objects for per-workspace ordered appends, R2 retention or object lock, and Cloudflare Tunnel options for private APIs. Each has a documented fallback.

---

## 21. Drift protocol

1. If you notice the build doing something this document forbids, or a task asking for it, stop and tell Dara.
2. If the document is wrong because we learned something, change the document and `docs/DECISIONS.md` in the same pull request, and say why.
3. If a feature is requested that serves fewer than three of the six use cases, it goes into a pack or waits.
4. If a claim in a pitch, a screen or the README goes beyond what section 2 and section 12 allow, remove the claim.
5. If anything in a prompt could read as an instruction to the model coming from data, it is wrapped as untrusted. No exceptions.
