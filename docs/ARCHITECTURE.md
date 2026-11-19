# trails architecture: a neutral investigation engine

Status: built and deployed. This is the design the code follows, and the build order below records the order it was built in. Milestone M5, a recorded run against a system we do not control, has not been done. Read `USE-CASES.md` first; the requirements here come from it.

## The idea in one paragraph

A business connects the read APIs it already has. It describes each one once: what it does, what it takes, what it returns. It defines a case type: what a case looks like, which tools may be used, what outcomes are possible, and the rules that decide when a person must look. trails then runs an agent that investigates each case by calling those tools, cites what it found, lets the deterministic rules decide the disposition, and hands the result back by webhook. Everything is recorded in a tamper-evident log. trails never writes to the business's systems.

The product is the contract between a business's API and an investigator. The code does not know what a transaction, a withdrawal or a parcel is. Configuration does.

## Principles

1. **Read-only by construction.** Tools can only read. Anything done in the customer's world is done by their own system, driven by an approved action delivered as a signed webhook, or by their own staff. The model cannot trigger it. This is the trust claim, so it is a property of the design, not a setting.
2. **The model proposes, rules decide.** The model never chooses a disposition. This already holds in the current code and stays.
3. **Config is data, versioned and immutable.** Tools and case types are rows with immutable versions. Every investigation records the exact versions it used, so an auditor can reconstruct what the system knew and which rules applied.
4. **Evidence or it did not happen.** Every claim cites a tool result and a path inside it. Claims that cannot be verified push the case to a person.
5. **Boring infrastructure.** Stay on Workers, D1, Queues, KV and R2. No new moving parts unless a use case in `USE-CASES.md` forces one.
6. **Three use cases or it waits.** A feature ships in the kernel only if at least three of the six use cases need it. Otherwise it belongs in a pack or is not built.

## System overview

```mermaid
flowchart LR
    subgraph Biz[Business systems]
        A[Their read APIs]
        W[Their backend]
    end

    subgraph T[trails]
        IN[Intake API and webhook mappers]
        Q[(Queue)]
        AG[Investigator: agent loop]
        GW[Tool gateway]
        PE[Policy engine]
        AU[(Ledger: linked, signed, anchored)]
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
    PE --> DB
    AG --> AU
    GW --> AU
    HP --> GW
    HP --> DB
    DB --> UI
    PE --> OW
    OW --> W
    W -.->|case outcome| IN
```

Seven parts, each with one job:

| Part              | Job                                                                   |
| ----------------- | --------------------------------------------------------------------- |
| Intake            | Turn an API call, a webhook or a form into a case                     |
| Investigator      | Run the model with the case's tools until it submits a decision       |
| Tool gateway      | The only code that talks to a customer API                            |
| Policy engine     | Turn a decision and tool facts into a disposition                     |
| Health prober     | Keep each tool's status honest                                        |
| Ledger            | Record every step as a signed, hash-linked, externally anchored entry |
| Outbound webhooks | Tell the business what was decided                                    |

## Domain model

Six concepts. Everything else is detail.

```mermaid
erDiagram
    WORKSPACE ||--o{ CONNECTION : has
    CONNECTION ||--o{ TOOL : exposes
    WORKSPACE ||--o{ CASE_TYPE : defines
    CASE_TYPE }o--o{ TOOL : may_use
    CASE_TYPE ||--o{ CASE : classifies
    CASE ||--o{ INVESTIGATION : has
    INVESTIGATION ||--o{ STEP : records
    STEP }o--o| TOOL : calls
```

| Concept       | What it is                                                              |
| ------------- | ----------------------------------------------------------------------- |
| Workspace     | One business. The unit of isolation, billing and configuration          |
| Connection    | A base URL, an allowed host and an auth method, with its secret         |
| Tool          | One read call on a connection, documented for the model                 |
| Case type     | Intake shape, allowed tools, outcomes, rules, SLA, instructions         |
| Case          | One thing to investigate, with its intake fields and deadline           |
| Investigation | One run of the agent on a case, with pinned tool and case type versions |

### Tables

About fourteen. `workspace_id` is on every row that belongs to a business.

| Table                                     | Notes                                                                                                                    |
| ----------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| `workspaces`, `members`, `api_keys`       | Members exist today as the team. API keys are scoped to a workspace and used for intake                                  |
| `connections`                             | Host allow-list, auth type, encrypted secret                                                                             |
| `tools`, `tool_versions`                  | Versions are immutable. `tools` points at the current one                                                                |
| `tool_health`, `tool_checks`              | Current state, plus a bounded history. See Health                                                                        |
| `case_types`, `case_type_versions`        | Immutable versions, same pattern                                                                                         |
| `cases`                                   | Intake fields as JSON, deadline, state                                                                                   |
| `investigations`                          | Pinned versions, model profile, decision, disposition, evidence validity                                                 |
| `steps`                                   | The append-only ledger entries, replacing `agent_steps`: case and workspace chains, full-value hashes, `tool_version_id` |
| `ledger_blocks`                           | Sealed batches: Merkle root, previous block hash, signature                                                              |
| `ledger_anchors`                          | Record of each head sent outside: webhook, write-once storage, public timestamp                                          |
| `actions`                                 | The existing append-only `analyst_actions`                                                                               |
| `webhook_endpoints`, `webhook_deliveries` | Outbound, signed, retried                                                                                                |
| `config`                                  | The existing key-value table, now per workspace                                                                          |

The bank tables (customers, merchants, devices, transactions, ledger, settlements) leave the core schema. They become the data behind a demo business. See Migration.

## Tools

A tool is a read-only HTTP call with a documented response. This is the heart of the product, so it is specified precisely.

```json
{
  "name": "get_transaction",
  "description": "Look up one payment by reference. Use it first, to confirm whether the money moved and what state the payment is in.",
  "connection": "paystack",
  "request": {
    "method": "GET",
    "path": "/transaction/verify/{reference}"
  },
  "inputs": {
    "reference": { "type": "string", "bind": "case.reference" }
  },
  "response": {
    "example": {
      "status": true,
      "data": {
        "status": "success",
        "amount": 250000,
        "currency": "NGN",
        "channel": "card",
        "customer": { "email": "ada@example.com" }
      }
    },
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

The shape is illustrative. Verify the real Paystack endpoint and fields against their current docs before building the pack.

### What the model sees

The gateway generates the function definition from this document, so nobody writes prompt text per tool:

- the name and description, as written by the person who knows the API
- a parameter schema containing only the inputs the model is allowed to supply
- a compact "Returns" section built from `response.fields`, plus one truncated example, capped by a token budget

Inputs marked `bind` are filled from the case and the model cannot change them. This is how the current `scope.ts` works (the model can only look at the case's own customer and transaction), generalised. It stops an investigation from reading records belonging to someone else, even if a tool result tells the model to.

### Gateway pipeline

Every call goes through the same steps, in order:

1. Validate arguments against the input schema. Free text arguments need a pattern or an enum.
2. Resolve the URL from the template. The model never supplies a URL, a header or a host.
3. Check egress. HTTPS only, host must match the connection's allow-list, and private address ranges are refused unless the connection is marked private and reached through a tunnel.
4. Attach credentials from the secret store. They are never logged, never returned by the API after saving, never in a prompt.
5. Call with timeout, bounded retry on idempotent failures, and a circuit breaker per tool.
6. Enforce the size cap, then parse.
7. Validate against the documented shape. A mismatch is recorded as drift and reported to the model, not silently accepted.
8. Apply masks. Masked values are all the model and the logs ever see (rule 9 today).
9. Store the masked response in the step, wrap it as untrusted content, and hash it into the chain.

Auth is a short plugin list: bearer, header key, basic, OAuth2 client credentials, and a signer interface for request signing. A new style is a new plugin, not a schema change.

Authoring a tool should take minutes: paste a cURL or point at an OpenAPI operation, run it once against a sample input, and the gateway captures the response, infers a shape, and shows the fields for the author to describe and mask. The result is shown in the UI before saving. Nothing here needs customer code.

## Tool health

Each tool is green, amber or red, and the dashboard shows it at a glance.

```mermaid
stateDiagram-v2
    [*] --> Unknown
    Unknown --> Green: first probe passes
    Green --> Amber: drift or slow
    Green --> Red: 3 failures in a row
    Amber --> Green: 3 passes in a row
    Amber --> Red: 3 failures in a row
    Red --> Amber: first pass
    Red --> Green: 3 passes in a row
```

- **Active probes.** A cron trigger fires every minute and enqueues probes for tools that are due (default every 5 minutes). A probe calls the tool with its `probe_input` and checks status code, latency and shape.
- **Passive signal.** Real investigation calls feed the same counters. A tool that is busy needs no probe.
- **Amber means contract drift or slowness**: the call worked but the response no longer matches the documented shape, or latency crossed the threshold. This is distinct from red, and it is the failure that quietly corrupts investigations.
- **Storage stays bounded.** Keep state changes, hourly rollups and the last 100 raw checks per tool. Raw checks for every tool every five minutes would be roughly 460,000 rows a day at 200 workspaces with 8 tools each.
- **Notifications** go out on state change, to a webhook or email.
- **Gating.** A case type lists `required_tools`. If one is red, the case waits in `waiting_on_tool` and retries. If an optional tool is red, the investigation proceeds, the gap is written into the trace, and confidence is capped.

## The investigation

```mermaid
sequenceDiagram
    participant In as Intake
    participant Q as Queue
    participant A as Investigator
    participant G as Tool gateway
    participant P as Policy engine
    participant H as Human
    participant W as Business webhook

    In->>Q: case created
    Q->>A: start investigation
    A->>G: tool calls (bound inputs)
    G-->>A: masked, shaped results
    A->>A: submit_decision (outcome, confidence, cited evidence)
    A->>P: decision and tool facts
    P-->>A: disposition and reason codes
    alt auto_resolve
        P->>W: case.decided
    else needs_review
        P->>H: queue with the full trace
        H->>W: approve, override or escalate
    end
```

### Prompt composition

The prompt is assembled, not written per business:

1. Platform preamble: untrusted-content rules, citation rules, "never guess", confidence caps when data is missing. Fixed, snapshot tested (the current prompt test pattern).
2. Case type instructions: a short paragraph from the business describing what a good investigation looks like.
3. The tool catalogue, generated.
4. The case facts, wrapped as untrusted.

### Decision shape

The `submit_decision` tool is generated per case type, so the outcome is an enum of that type's outcomes:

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

Evidence validation tightens from "the step exists" to "the path exists in the stored response and, if a quote is given, matches it". An unverifiable claim makes the evidence invalid and forces review.

## Rules

Rules are data, edited in the dashboard, evaluated in order, first match wins. The expression language is a small tree with no scripting:

```json
{
  "key": "failed_withdrawal",
  "sla_hours": 72,
  "outcomes": [
    { "key": "reverse", "auto_eligible": true, "adverse": false },
    { "key": "reject", "auto_eligible": false, "adverse": true },
    { "key": "escalate", "auto_eligible": false, "adverse": false }
  ],
  "rules": [
    {
      "id": "settled_means_no_reversal",
      "when": {
        "all": [
          { "fact": "tool.get_settlement.data.settled", "eq": true },
          { "fact": "decision.outcome", "eq": "reverse" }
        ]
      },
      "then": { "disposition": "needs_review", "reason": "settlement_contradicts_decision" }
    },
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
  ],
  "default": { "disposition": "needs_review", "reason": "no_rule_matched" }
}
```

Facts come from four places: `case.*`, `decision.*`, `evidence.*`, and `tool.<name>.<path>`. The last is what lets a rule check the data directly instead of trusting the model's summary, and it is what the Grey and Interswitch cases need.

**Guardrails live in code and cannot be configured away:**

- Invalid evidence means `needs_review`.
- An outcome not marked `auto_eligible` means `needs_review`.
- An adverse outcome, one that goes against the customer, means `needs_review` with the reason `adverse_requires_human`, even when it is auto-eligible and a rule says `auto_resolve`. Every outcome carries an `adverse` flag; unset counts as adverse (D-129). trails never rejects a customer on its own.
- A sensitive hold never reaches the customer (D-130). A case type can name the tool facts that mark one in `sensitive_when`, for example `tool.get_user_holds.data.latest_reason_class eq compliance`. A matching case goes to `needs_review` with the reason `compliance_review`, is flagged `sensitive` and lands in the `compliance` queue. Anyone without `cases.view_sensitive` sees only a neutral status on every surface: the support and case views, the case list, the overview, insights, the trace, actions and approvals, the proof bundle, and every outbound webhook for that case.
- A workspace in `recommend_only` mode never auto-resolves.
- A red required tool means no decision.
- Rules never see secrets and never change an outcome. They only choose a disposition.

**Simulator.** Before a rule change goes live, replay it over past investigations and show which dispositions would have flipped. Stored masked tool responses make this free of customer API calls. The same replay supports model and prompt changes, and generalises today's `pnpm eval` to a per-case-type golden set.

## Resolution actions

Investigation and resolution are two separate things with two separate mechanisms. The model investigates. The system resolves.

**The model never calls a resolution action.** Its tools are the read tools plus `submit_decision`, which only proposes an outcome. The rule evaluator picks the disposition. Only then does the action executor run, and it takes its parameters from the case record, never from model output. This keeps the project rule that the policy engine decides, and it means a prompt-injected note cannot get within one step of moving money.

### Three kinds of capability

| Kind            | Examples                                           | Triggered by                        | Approval                    |
| --------------- | -------------------------------------------------- | ----------------------------------- | --------------------------- |
| Read tool       | status lookup, ledger, settlement, switch response | the model, freely                   | none                        |
| Internal action | escalate, reject, close, assign, add note          | the executor, after the disposition | none by default             |
| External action | reversal, refund, hold funds, block card           | the executor, after the disposition | analyst approval by default |

Internal actions only change state inside trails and are reversible, so they run automatically. External actions change state in the customer's system and get their own controls.

### Action definitions

Actions are data, like tools, and belong to a case type outcome:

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

Every parameter is bound from `case.*`, `tool.<name>.<path>`, a constant, or the action's own id. There is no `from: "decision.*"` for money or account fields. The only thing the model contributes is which outcome was proposed, and a rule has already accepted or rejected that.

### Lifecycle

```
proposed -> awaiting_approval -> approved -> sent -> confirmed
                 |                              |
                 +-> rejected                   +-> failed -> retrying -> failed_final
```

- An action row is created when the disposition is set, in `proposed`.
- If the disposition is `auto_resolve` and the workspace allows auto-execution for this action, it skips approval. Otherwise it waits for an analyst, and the analyst can approve, edit nothing, or reject with a reason.
- `sent` means the webhook was delivered or the API call returned. It is not the end. The case closes only when `confirmed`: a read tool re-checks the customer's system and the `expect` condition holds. If confirmation does not arrive before a deadline, the case goes to `needs_review` with the action still open.
- Each transition appends an audit entry to the hash chain, with the action id, actor (system or analyst), and a hash of the exact payload that was sent.
- Rows in `actions` follow the same append-only rule as steps. State changes are new `action_events` rows, never updates or deletes.

### Safety controls

- **Idempotency.** The action id is the idempotency key, passed to the customer. A retry can never reverse twice, and the executor refuses to create a second action for the same case and key.
- **Hard caps.** `max_amount_minor` on the action, a per-workspace daily total, and a per-workspace count limit. Hitting a cap forces approval and cannot be turned off by a rule.
- **Shadow mode.** A workspace flag, stronger than `recommend_only`. The executor builds the full payload, writes the audit entries and marks the action `shadow`, but sends nothing. This is the pilot configuration, and the output is the evidence a customer needs to trust auto-execution: what would have been sent, and how often analysts agreed.
- **Kill switch.** One workspace-level control that stops all external actions immediately. In-flight approvals stay queued.
- **Delivery.** Outbound webhooks first: signed with HMAC, retried through the queue, at-least-once with the action id as event id. The customer's own system performs the reversal, so trails holds no write credentials to a ledger. Direct API delivery is a later option for customers who ask for it, and uses the same executor, the same bound params and the same connection allow-list.
- **Guardrails in code, in addition to those under Rules:** no external action without a confirmed valid decision, no external action when a required tool is red, no external action in `recommend_only` or `shadow`, and no external action above its cap without approval.

### Rules and actions together

Rules still choose only the disposition. Per outcome, the case type says which actions follow, and the workspace says per action whether auto-execution is permitted. Turning it on is a deliberate step: the dashboard shows the simulator's agreement rate for that case type, and the shadow log, before it allows the switch.

## Intake and outcomes

- `POST /v1/cases` with an API key and an idempotency key. Body is validated against the case type's intake schema.
- **Webhook intake with a mapping.** An inbound endpoint takes a provider's own payload, such as a dispute event, and maps fields to the intake schema with paths. This is what lets a gateway's dispute webhook feed trails with no code.
- A dashboard form generated from the intake schema, and CSV import for backlogs.
- **Outbound:** `case.decided`, `case.escalated`, `case.resolved`, signed with HMAC, retried through the queue, at-least-once with an event id. Decision events and action events (`action.proposed`, `action.approved`, `action.sent`) use the same delivery path. The business's system performs any reversal or refund, driven by an approved action. See Resolution actions.

## Ledger

The audit log becomes a ledger: tamper-evident, linked across cases, signed, and anchored outside our own database. It is not a blockchain. There is one writer, so there is nothing to reach consensus on. Signed blocks with external anchors give the same tamper evidence with far less machinery.

**What it can and cannot claim.** A hash chain alone shows that history was edited only if the edited copy is compared with an unedited one. Anyone who controls the database can rewrite every row and recompute every hash, and the chain will still verify. The anchors in this section are what close that gap: after a head has been sent outside, a rewrite also needs the signing key and every external copy. The product says "tamper-evident, with external anchors" and shows how to check it. It never says "unbreakable".

### Layers

| Layer     | Chain                                       | Linked by                                             |
| --------- | ------------------------------------------- | ----------------------------------------------------- |
| Entry     | One chain per case                          | `prev_hash` of the previous entry in the same case    |
| Workspace | One chain of entries across all cases       | `ws_prev_hash` of the previous entry in the workspace |
| Block     | A sealed batch of workspace entries         | Previous block hash plus the Merkle root of the batch |
| Anchor    | A signed block head sent outside the system | The block hash                                        |

Every entry sits on two chains at once. Deleting a whole case, inserting one afterwards, or moving a step to another case breaks the workspace chain even when the case chain looks fine.

### Entry format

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

- `hash` is SHA-256 over a fixed, versioned encoding of every field above it, using canonical JSON with sorted keys and no insignificant whitespace. The encoding version is part of the hash input so the format can change without ambiguity.
- The hash covers workspace, case, investigation, seq, timestamp, kind and tool version. Today's hash leaves out timestamp and investigation, which lets either be edited without detection. That changes.
- `input_hash`, `output_hash` and `payload_hash` commit to the **full** values. The stored copy may be truncated or masked for display and cost, and the truncation never weakens the proof, because the hash is taken over the full value before it is shortened. Where the full value is not retained, the hash is what remains.
- Timestamps come from the server only. An entry whose timestamp goes backwards relative to its predecessor is rejected at append time.
- Entry kinds cover investigation steps, decisions, dispositions, action transitions, analyst actions, configuration changes (tool and case type versions published) and access events. Action entries carry the hash of the exact payload that was sent, which ties this section to Resolution actions.

### Blocks

Entries are sealed into a block when either N entries have accumulated or T seconds have passed, whichever comes first.

```
block.hash = SHA256(canonical_json({
  record, encoding_version, workspace_id, block_no, prev_block_hash,
  first_ws_seq, last_ws_seq, merkle_root, sealed_at
}))
```

- `merkle_root` is the root of a binary Merkle tree over the entry hashes in the block, with domain-separated leaf and node hashing to prevent second-preimage tricks.
- **Inclusion proofs.** A single entry can be proven to be part of a sealed block with the sibling hashes up to the root. A customer or regulator can verify one case without seeing any other case in the block.
- Blocks are append-only like steps. A block is never edited, and an empty period seals no block.

### Signing

- Each block is signed with Ed25519 over `block.hash`. The public key is published at a well-known path and recorded in the ledger itself when it is created or rotated.
- The private key is a Worker secret. Enterprise workspaces can hold their own key, so that even we cannot produce a valid block for them. Verify the current Web Crypto Ed25519 support in the Workers runtime before depending on it (project rule 10); if it is missing, use ECDSA P-256 and note it in `DECISIONS.md`.
- Key rotation writes a key record that announces the new key and is signed by the old one, and a ledger entry that carries it. Verifiers follow the chain of keys, and accept a block only from the key that was current when it was sealed.

### Anchoring

A signed head stays under our control until it leaves. Anchors, from cheapest to strongest:

1. **Customer webhook.** `ledger.sealed` is delivered to the workspace's registered endpoint with the block number, hash, Merkle root and signature. The customer keeps their own copy. This is the main anchor and costs nothing.
2. **Write-once storage.** Heads are written to an R2 bucket with retention or object lock if the account supports it. Check Cloudflare's documentation for the current capabilities before relying on this.
3. **Public timestamp.** Optional: publish the head hash to a transparency log or a timestamping service, so a third party can attest the head existed by a given time. This is for customers who need proof that does not depend on us or on them.

Each anchor attempt is itself recorded as a ledger entry, so a missing anchor is visible.

### Verification

- `GET /v1/ledger/verify?workspace=...&from=...&to=...` walks both chains over the range, recomputes hashes, checks the Merkle roots and signatures, and compares block hashes with the recorded anchors. It returns the first break, with the entry and the reason.
- `GET /v1/cases/{id}/proof` returns a case bundle: the entries, their inclusion proofs, the sealed block headers, the signatures and the public keys. It contains no secrets.
- **Offline verifier.** A small standalone script, with no dependency on our service and no network access, takes a bundle and checks it end to end. A bank's auditor or the regulator can run it themselves. Shipping this is the point of the design: trust comes from checking, not from our word.
- The dashboard Audit screen shows the verification status of the current range, the last sealed block, and the last anchor of each kind. A failure shows the first broken entry and stops the case from showing as clean.
- Verification runs on a schedule in the queue, and a break raises an alert and an access-log entry.

### Rules for the code

- Entries and blocks follow the existing append-only rule. A test greps for UPDATE and DELETE on every ledger table, as it does for steps and analyst actions today. Analyst actions move onto the ledger instead of keeping a separate chain.
- Appends for one workspace are serialised through a single point, since the workspace chain needs a total order. Use a Durable Object per workspace for this, and check Cloudflare's current documentation first (rule 10). The per-case serialisation in `audit.ts` is the same idea at a smaller scale.
- Hashing, canonical encoding, Merkle building, proof checking and signing are pure functions with unit tests, including known-answer vectors and tests that flip a single bit in each field and expect a failure.
- Nothing outside the ledger module can create an entry with a hash. Callers pass facts, and the module computes the rest.

### Migration from today

| Today                                                       | Becomes                                                        |
| ----------------------------------------------------------- | -------------------------------------------------------------- |
| Per-investigation chain over seq, kind, tool, input, output | Per-case chain plus workspace chain over the full entry format |
| Hash excludes timestamp and investigation                   | Hash covers both                                               |
| Truncated preview is what gets hashed                       | Full value is hashed, the preview is stored separately         |
| `analyst_actions` as its own table                          | Entries on the ledger, with the table kept as a read view      |
| No anchoring                                                | Webhook anchor first, write-once storage next                  |
| `GET /audit` chain verification                             | The ledger verify endpoint, plus the offline verifier          |

The hash format changes, so existing hashes are not carried over. The seed is regenerated and the tests updated. Nothing in production depends on the old format.

## Dashboard

| Area        | Shows                                                                                                            |
| ----------- | ---------------------------------------------------------------------------------------------------------------- |
| Overview    | Cases by state, deadlines at risk, tool health summary, auto-resolve rate                                        |
| Cases       | Queue with filters and deadline rings; case detail with the trace, evidence, decision and actions (exists today) |
| Tools       | List with status dots and latency; detail with definition, sample, drift, probe history, and a Try it panel      |
| Case types  | Intake schema, tool picker, outcomes, rules editor, simulator                                                    |
| Connections | Hosts, auth, secret rotation                                                                                     |
| Audit       | Ledger status, range verification, last block and anchors, proof download, analyst actions, access log           |
| Settings    | Model profiles, members, API keys, webhooks                                                                      |

The existing design system, shell, case detail and audit screens carry over. Tools, Case types and Connections are new.

## Roles and access

Four roles, in two separate planes. The platform plane runs the service. The workspace plane is a tenant's own space. A platform operator is never a member of a workspace, and no workspace role can reach the platform plane.

### The roles

| Role                | Plane     | Who                                      | Purpose                                                                          |
| ------------------- | --------- | ---------------------------------------- | -------------------------------------------------------------------------------- |
| `platform_operator` | Platform  | Our team                                 | Run the service, onboard tenants, watch health and usage. Cannot see tenant data |
| `admin`             | Workspace | The tenant's owner or head of operations | Configure everything: tools, case types, rules, members, keys, safety switches   |
| `analyst`           | Workspace | The tenant's dispute team                | Work cases: review evidence, approve or reject actions, override decisions       |
| `support`           | Workspace | The tenant's customer support staff      | See case status and outcomes to answer customers. No evidence, no decisions      |

The workspace plane has `admin`, `analyst` and `support`, and `platform_operator` sits in the platform plane. `support` replaced the earlier `viewer` with a narrower view.

### Permission matrix

| Capability                                                                     | Platform operator | Admin         | Analyst       | Support                |
| ------------------------------------------------------------------------------ | ----------------- | ------------- | ------------- | ---------------------- |
| System health, queue depth, error rates, uptime                                | Yes               | No            | No            | No                     |
| Aggregate metrics: cases, investigations, tokens, cost, per tenant, no content | Yes               | Own workspace | Own workspace | No                     |
| List tenants, plan, status, usage counts                                       | Yes               | No            | No            | No                     |
| Create a workspace, invite its first admin, suspend or restore                 | Yes               | No            | No            | No                     |
| Platform releases, global model and provider settings                          | Yes               | No            | No            | No                     |
| View case contents, evidence, tool responses, trace                            | No                | Yes           | Yes           | No                     |
| View case status, deadline, outcome, message to the requester                  | No                | Yes           | Yes           | Yes                    |
| Create a case (form or intake)                                                 | No                | Yes           | Yes           | Yes                    |
| Add a note visible to staff                                                    | No                | Yes           | Yes           | Yes                    |
| Approve or reject an external action, override a decision (reason required)    | No                | No by default | Yes           | No                     |
| Escalate a case                                                                | No                | Yes           | Yes           | Request only           |
| Create and edit tools, connections, secrets                                    | No                | Yes           | No            | No                     |
| Test a tool with sample input                                                  | No                | Yes           | No            | No                     |
| View tool health                                                               | Aggregate only    | Yes           | Read only     | No                     |
| Edit case types, rules, instructions, publish versions                         | No                | Yes           | No            | No                     |
| Run the simulator and replay                                                   | No                | Yes           | Read results  | No                     |
| Turn on auto-resolve, auto-execution, shadow mode, kill switch                 | No                | Yes           | No            | No                     |
| Manage members and roles, API keys, webhooks, model profile                    | No                | Yes           | No            | No                     |
| View the ledger, verify, download a proof bundle                               | No                | Yes           | Yes           | Own cases, status only |
| View the access log                                                            | No                | Yes           | No            | No                     |

Roles are fixed bundles of permissions. Code checks permissions, never role names, as `permissions.ts` does today. Adding a fifth role later, such as a read-only `auditor` for a regulator who needs proof bundles and the ledger, means a new bundle and no code changes elsewhere.

### The platform plane

The platform plane answers "is the service healthy and how are we doing" and never "what is in that tenant's cases".

- **Separate sign-in and separate routes.** Platform routes live under their own prefix with their own session type. A workspace session is rejected there, and a platform session is rejected on every workspace route. Platform operators sign in with MFA, which is required.
- **No content access by construction.** Platform handlers read from aggregate tables only: counters written at event time, such as cases opened, investigations run, token and cost totals, queue depth, error counts, latency percentiles, and tool health counts by colour. They never query case, step, ledger or tool-response tables. A test greps platform code for those tables, in the same style as the append-only test.
- **No impersonation.** There is no "sign in as tenant". An operator has no workspace session and cannot create one.
- **Small numbers are hidden.** A metric from a very small workspace, or a very small slice of one, is shown as a range or bucket, so aggregates do not leak individual cases.
- **Onboarding.** An operator creates the workspace, picks a plan and region, and invites the first admin by email. The admin sets their own credentials. The operator never sees them. After that the operator's access to the workspace is limited to status, plan, usage counts and the suspend switch.
- **Suspension.** Suspending stops new investigations and external actions and blocks sign-in. It deletes nothing. It writes an entry to the tenant's ledger, so the tenant can see who suspended them and when.
- **Break glass.** If support work needs a look inside a workspace, the tenant admin grants it: time-boxed, scoped to named cases, read-only, and written to the tenant's ledger and access log with the operator's identity. There is no other route to tenant data.
- **Operator actions are audited.** Every platform action goes to a platform ledger that the operator team cannot edit, and tenant-affecting actions also appear on the tenant's ledger.

### The workspace plane

- **Admin.** Owns configuration and safety. Admins create tools and connections, publish case type and rule versions, invite staff, issue API keys, and decide whether auto-resolve and auto-execution are on. By default an admin does not approve actions. That keeps separation of duties: the person who writes the rules is not the person who approves what they produce. A workspace may grant an admin the analyst permissions explicitly, and doing so is logged.
- **Analyst.** Owns decisions on cases. Analysts see the trace and evidence, read masked values, approve or reject proposed actions, and override a decision with a required reason. They see tool health but cannot change tools, rules or limits.
- **Support.** Owns the conversation with the customer. Support sees where a case is in plain words, a reply to send drafted from case fields only, the next step and who owns it, the deadline, and the case notes (D-134), and can create cases and add notes. Support never sees tool responses, evidence or the trace, and cannot approve anything. They can ask an analyst to escalate. The case view for support is its own response shape. A sensitive hold (D-130) shows support, and anyone else without `cases.view_sensitive`, only a neutral status and message. The API returns fewer fields for this role, so the browser never receives data it should not show.
- **Reveal.** Masked values stay masked for every role by default. A reveal, where a workspace permits it for analysts, is a separate permission, needs a reason, and is written to the access log and the ledger.

### Rules for the code

- **Two guards.** A platform guard and a workspace guard, applied at the route group level. A route without one fails a test.
- **Scope plus permission.** Every workspace query takes the workspace scope from the session, never from the request, and every handler checks a permission.
- **Field-level views.** Response schemas per role for case detail, so support gets a smaller schema and not a hidden column.
- **Role changes.** The existing guards stay: no self role change, no removing or suspending the last active admin. Changes are ledger entries. Enabling auto-execution is a two-step action: an admin proposes it, a different admin confirms it, if the workspace has more than one admin.
- **Sessions.** MFA required for platform operators and admins. Short sessions for platform operators. SSO is later work.
- **Access log.** Every read of case contents by an analyst, an admin or a break-glass operator is logged with who, which case, and why when a reason is required.

### Migration from today

| Today                                                                                           | Becomes                                                                                                                                                                                                                         |
| ----------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `STAFF_ROLES`: admin, analyst, viewer                                                           | `admin`, `analyst`, `support` in the workspace plane, `platform_operator` in the platform plane                                                                                                                                 |
| `viewer`                                                                                        | `support`, with a reduced case response shape                                                                                                                                                                                   |
| Permissions `cases.view`, `audit.view`, `cases.act`, `settings.edit`, `demo.use`, `team.manage` | Split into finer permissions, for example `cases.view_status`, `cases.view_evidence`, `actions.approve`, `tools.manage`, `rules.publish`, `safety.manage`, `team.manage`, `ledger.view`, `platform.metrics`, `platform.tenants` |
| Team management screen                                                                          | Per workspace, with the platform onboarding flow added                                                                                                                                                                          |

## Tenancy, security and deployment

- **Isolation.** One D1 database with `workspace_id` everywhere to start. The repository layer takes a scope object and every query must use it. A test greps for queries without a scope, in the same way the append-only test works today. Moving a large workspace to its own database is possible later because the scope is already a parameter.
- **Secrets.** Encrypted with AES-GCM using a per-workspace key derived from a master secret held as a Worker secret. Write-only through the API.
- **SSRF.** The model never supplies a destination. Hosts come from the connection allow-list and are re-checked at call time against private ranges.
- **Private APIs.** Banks will not expose internal APIs to the internet. Self-hosted, trails runs on the tenant network and reaches them directly through the allow-list. Hosted, reach them through Cloudflare Tunnel, and verify the current options in Cloudflare's documentation before committing to a design (project rule 10).
- **Prompt injection.** Tool output is untrusted and wrapped. Bound inputs mean a hostile record cannot redirect a lookup to another person's data.
- **PII.** Mask on ingestion per field. Models only ever see masked values. Self-hosted, case data and the model both stay in the tenant network. Hosted workspaces that cannot send data to a model provider use the on-premise model profile, which already exists.
- **Cost control.** Token budget per investigation, step cap, per-workspace monthly limits, and a response cache for repeated identical tool calls.
- **Two deployment shapes (D-127).** Hosted: multi-tenant on Cloudflare, run by us, which is what exists today. Self-hosted: the whole system, model included, as containers in the tenant's network, run by the tenant; the default for regulated tenants and planned (G06 to G11 in `docs/GRAND.md`). The same code serves both, and a single tenant is a workspace count of one. In the self-hosted shape the agent is sealed (law 17 in `docs/TRAILS.md`): the model host has no route out, and only the gateway reaches tenant systems, read-only, through the allow-list.

## What stays and what changes

| Today                                                                                     | Becomes                                                                                                               |
| ----------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| `audit.ts` hash chain, append-only tables and tests                                       | Extended into the ledger: wider hash, workspace chain, blocks, signing, anchors. See Ledger                           |
| Provider-agnostic AI layer and profiles                                                   | Kept as is                                                                                                            |
| Queue producer, consumer, limiter                                                         | Kept, plus probe jobs and webhook delivery                                                                            |
| Staff access, roles, team, access log                                                     | Kept, scoped by workspace, with `viewer` becoming `support` and a separate platform plane added. See Roles and access |
| `loop.ts` and `executor.ts`                                                               | Generalised: tools and decision schema come from the case type                                                        |
| `evidence.ts`                                                                             | Tightened to verify paths and quotes                                                                                  |
| `agent/tools/*.ts` (eight in-process tools)                                               | Deleted. Become eight tool definitions in the demo pack                                                               |
| `policy.ts` and the `policy.*` config keys                                                | Replaced by the rule evaluator plus the code guardrails                                                               |
| `prompt.ts`                                                                               | Replaced by the composer                                                                                              |
| `CLASSIFIED_TYPES`, `RESOLUTION_ACTIONS`, bank reason codes in shared                     | Move into case type configuration. Shared keeps only platform codes                                                   |
| `customers`, `merchants`, `devices`, transactions, ledger, settlement tables and the seed | Move behind a demo API served by the Worker. They are not part of the core schema                                     |
| `disputes` and `/disputes`                                                                | Become `cases` and `/cases`                                                                                           |

The demo move matters. The eight current tools become tool definitions that call a built-in demo bank API. The existing 40 seeded cases and `pnpm eval` then test the new kernel end to end, with no loss of what works today. Success for the first milestone is that accuracy matches the current numbers.

## Packs

A pack is a JSON bundle containing a case type, tool definitions with sample responses, rules and instructions. Importing one creates the rows. A pack is not code and not a plugin, so onboarding a business is mostly choosing a pack and adding credentials.

First packs: `failed-withdrawal` (the current demo), `chargeback-response`, `payment-not-credited`, `onchain-deposit`, `onchain-withdrawal` (D-132), `ledger-transfer` (D-139), `issued-card-dispute` (D-140), `withdrawal-delayed`. Packs are files in the repo, reviewed like any other change.

## Public API sketch

```
POST   /v1/cases                      create a case (API key, idempotency key)
GET    /v1/cases/{id}                 state, decision, disposition, trace link
POST   /v1/intake/{endpoint_id}       provider webhook with mapping
GET    /v1/tools                      list with health
POST   /v1/tools/{id}/test            run once with a sample input
POST   /v1/case-types/{id}/simulate   replay rules over past investigations
POST   /v1/webhooks                   register an outbound endpoint
```

Dashboard routes use the same API with sessions. Schemas stay Zod, the client stays Orval generated, as today.

## Build order

| Milestone              | Outcome                                                                                                                                                                                              | Done when                                                                                                                                                               | Size            |
| ---------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------- |
| M1 Kernel              | Tools as data, gateway, generic agent, rule evaluator, workspace scoping, demo bank API                                                                                                              | `pnpm eval` on the 40 seeded cases meets today's accuracy and evidence validity                                                                                         | Large           |
| M2 Tools               | Authoring from cURL, response capture, shape inference, Try it, health prober and status UI                                                                                                          | A new tool goes green in under ten minutes without code                                                                                                                 | Large           |
| M3 Case types          | Case type editor, rules editor, simulator and replay                                                                                                                                                 | A rule change shows which past cases flip before it ships                                                                                                               | Medium          |
| M4 Integration surface | API keys, intake mapping, outbound webhooks, secret encryption, multiple workspaces                                                                                                                  | A second workspace runs a different case type, isolated from the first                                                                                                  | Medium          |
| M4d Roles              | Platform plane and guards, `support` role with reduced response shapes, finer permissions, onboarding flow, aggregate metrics tables, break-glass grants, two-admin confirmation for safety switches | A platform session cannot read any case table (tested); a support session never receives evidence fields; a new tenant is onboarded without an operator seeing its data | Medium          |
| M1b Ledger             | Entry format with full-value hashes, workspace chain, blocks with Merkle roots, Ed25519 signing, verify endpoint, offline verifier                                                                   | Flipping one bit in any stored field or removing any entry makes verify fail at that entry; the offline verifier agrees with the server on a case bundle                | Medium          |
| M4c Anchors            | `ledger.sealed` webhook anchor, write-once storage, anchor entries, scheduled verification and alert                                                                                                 | A rewritten database fails verification against the anchor a test customer received                                                                                     | Small           |
| M4b Actions            | Action definitions, executor, approval queue, shadow mode, caps, kill switch, confirm-by-read, action audit entries                                                                                  | In shadow mode, the 40 seeded cases produce the correct payloads, none sent; with approval on, a reversal reaches a test webhook once, even under retries               | Medium          |
| M5 Proof               | A real pack against a provider's sandbox, for example Paystack's test mode                                                                                                                           | Recorded end to end run on a system we do not control                                                                                                                   | Small to medium |

`pnpm eval`, the seeded demo cases and the demo bank API no longer exist in the repository, so the "Done when" column for M1 and M4b describes how those milestones were checked at the time.

M5 is the one that proves the claim. A demo on our own mock data shows the interface. A demo on someone else's sandbox shows the product.

## What we are not building

- Direct write calls into customer systems from the model, or with parameters taken from model output. Webhook-delivered actions with approval are in scope.
- A workflow or automation builder.
- Custom code execution or scripts in tools or rules.
- Retrieval over documents. A knowledge base is just another read tool.
- Ticketing, chat or email handling. Webhooks connect to those.
- Model training or fine-tuning.
- Case assignment beyond a simple queue and an owner field.

## Risks and open questions

1. **Authoring quality is the bet.** If describing a tool is hard, nobody writes good descriptions and investigations get worse. Mitigation: sample capture, inferred fields, a Try it panel, and packs that ship good descriptions.
2. **Tool response size and cost.** Large records burn tokens and money. The gateway truncates by declared fields first, and the response preview counts against a budget.
3. **Liability.** Recommending money movement is serious, and executing it more so. Auto-resolve and auto-execution stay off by default for every case type, and a workspace turns them on per outcome with a value cap. Shadow mode comes first.
   3a. **Executor correctness.** A bug in the executor is worse than a bug in the agent, because it acts. It gets the heaviest tests in the repo: idempotency under retry, cap enforcement, state machine transitions, and a grep test that no code path builds action params from decision fields.
   3b. **Confirmation gaps.** Some customer systems cannot be read back after a reversal. Those actions can only reach `sent`, and the case type must say so. The dashboard shows such cases as unconfirmed, not closed.
   3e. **Operator trust.** "We don't see tenant data" is a claim a bank will test. It must hold in code (aggregate-only handlers, no impersonation, a test over platform queries) and be visible in the tenant's ledger when we act. Break glass exists because support will need it, and it must stay tenant-granted.
   3c. **Ledger overclaiming.** Hashes without anchors only show edits to someone who holds an unedited copy. The pitch and the UI describe it as tamper-evident with external anchors, and anchoring must ship before the claim is made to a customer.
   3d. **Ledger cost and throughput.** One ordered chain per workspace serialises writes. Batch appends per investigation step, seal on a timer, and measure before choosing block sizes.
4. **Shape drift** in customer APIs will happen. It is detected and shown. It cannot be prevented.
5. **Replay data retention.** Replay needs stored masked responses. Retention length is a customer decision, and some will want none, which disables replay for them.
6. **Cloudflare coupling.** Decided (D-127): self-hosted is a requirement for regulated tenants and their default shape. The pilot runtime is the same Worker on `workerd` and Miniflare in a container, which keeps every binding and the code unchanged; it is single node. The work is G05 to G11 in `docs/GRAND.md` (offline audit, image, scheduler, sealed compose stack, backups, tenant-owned keys, staff SSO). A production build on a managed database is the remaining coupling, planned and not built.
7. **Pricing unit.** Per case, per investigation, or per workspace. Not an engineering question but it affects metering, so decide before M4.
8. **Which case type leads the pitch.** Failed withdrawal, which is our best developed. The generality is the second slide.
