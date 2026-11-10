# PRD: AI-Powered Transaction Investigation and Resolution Agent

**Hackathon track:** AI-Powered Transaction Investigation and Resolution
**Status:** Draft v1
**Scope:** Hackathon MVP, with a production roadmap

---

## 1. Overview

An AI-agnostic agent that investigates disputed transactions end to end. When a customer disputes a transaction, the agent gathers evidence from the bank's systems, reasons over it, decides on an outcome (auto-resolve, escalate, or reject) with a confidence score, and produces an auditable case summary and a draft customer message.

The agent works with hosted models and with **on-premise models**, so banks can keep customer and transaction data entirely within their own infrastructure.

**One-line pitch:** An AI-agnostic dispute agent. Use any cloud model, or run on-premise models so your customer data never leaves your walls.

---

## 2. Problem Statement

Banks resolve disputed transactions through slow, manual investigations.

| Pain point            | Detail                                                                                                                                                                                                                       |
| --------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Slow**              | Analysts pull records from several systems (transaction logs, ledger, device data, merchant and settlement status) and piece them together. Resolution takes days or weeks.                                                  |
| **Costly**            | Dispute volume grows with digital payments, but the work scales linearly with headcount. Routine cases (duplicate charges, failed transfers that still debited the customer) consume the same analyst time as complex fraud. |
| **Inconsistent**      | Different analysts reach different outcomes on similar cases, with poorly documented reasoning, creating audit and compliance risk.                                                                                          |
| **Bad for customers** | Waiting on a refund for money that has already left the account erodes trust in digital banking. Failed-transfer disputes are especially common in markets like Nigeria.                                                     |
| **Data-sensitive**    | Banks are reluctant to send customer data to external AI vendors because of data-residency and regulatory concerns, which blocks most AI adoption in this area.                                                              |

---

## 3. Goals and Non-Goals

### Goals

1. Resolve routine disputes in seconds instead of days.
2. Give analysts a pre-built, evidence-backed case file for complex cases.
3. Make every decision explainable and auditable.
4. Be **AI-agnostic**: work with hosted models and on-premise models through configuration alone.
5. Keep a human in the loop for low-confidence or high-risk decisions.

### Non-Goals (hackathon)

- Integration with real core banking or card switch systems (mocked with synthetic data).
- Production-grade fraud scoring or real-time transaction monitoring.
- Regulatory certification or a full compliance audit.
- Customer-facing dispute intake UI (the MVP uses an analyst dashboard and seeded cases).

---

## 4. Users and Personas

| Persona                         | Needs                                                                                                                           |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| **Dispute analyst**             | A prioritized case queue, a clear view of the evidence and the agent's reasoning, and one-click approve, override, or escalate. |
| **Operations or fraud manager** | Visibility into resolution time, auto-resolution rate, escalation rate, and agent accuracy.                                     |
| **Compliance or audit officer** | A complete, immutable trail of every agent step, tool call, and decision.                                                       |
| **Customer (indirect)**         | A fast resolution and a clear, plain-English explanation.                                                                       |
| **Bank IT or security**         | Deployment flexibility (cloud or fully on-premise) and control over where data and models live.                                 |

---

## 5. Solution Summary

For each dispute, the agent:

1. **Gathers evidence** by calling tools: transaction record, customer history, device and location data, merchant details, related transactions, and ledger and settlement status.
2. **Reasons** over the evidence. Is it a duplicate? A failed settlement? A known fraud pattern? A legitimate transaction?
3. **Decides** one of three outcomes with a confidence score:
   - **Auto-resolve** (for example refund or reversal)
   - **Escalate** to a human analyst
   - **Reject** the dispute
4. **Explains** the outcome with a plain-English case summary citing evidence, plus a draft customer message.

---

## 6. Supported Dispute Types (MVP)

| Type                                        | Typical evidence                                                                      | Expected outcome                                        |
| ------------------------------------------- | ------------------------------------------------------------------------------------- | ------------------------------------------------------- |
| **Failed transfer with debit**              | Debit exists in ledger, no credit at destination, settlement status failed or pending | Auto-resolve: reversal                                  |
| **Duplicate charge**                        | Two identical transactions (amount, merchant, short time gap)                         | Auto-resolve: refund duplicate                          |
| **Unauthorised payment**                    | New device or location, unusual amount, velocity anomalies, no prior merchant history | Escalate (high risk) or auto-resolve at high confidence |
| **Merchant non-delivery**                   | Settled payment, merchant flagged, customer complaint history                         | Escalate                                                |
| **Legitimate transaction (customer error)** | Consistent device, location, and history; matches the customer's pattern              | Reject with explanation                                 |

---

## 7. Functional Requirements

### 7.1 Dispute intake and queueing

- **FR-1:** The system accepts a dispute via API (transaction ID, customer ID, dispute reason, optional notes).
- **FR-2:** Each dispute creates a case and enqueues an investigation job.
- **FR-3:** Cases are processed in parallel and independently.

### 7.2 Investigation agent

- **FR-4:** The agent runs a tool-calling loop until it has enough evidence or hits a step limit.
- **FR-5:** The agent has access to the following tools:

| Tool                        | Purpose                                            |
| --------------------------- | -------------------------------------------------- |
| `get_transaction`           | Fetch transaction details                          |
| `get_customer_history`      | Past transactions, disputes, and behavior baseline |
| `get_ledger_entries`        | Debit and credit entries for the transaction       |
| `get_settlement_status`     | Settlement and reconciliation state                |
| `get_device_and_location`   | Device fingerprint and geolocation signals         |
| `get_merchant_info`         | Merchant profile and dispute rate                  |
| `find_related_transactions` | Duplicates and nearby transactions                 |

- **FR-6:** The agent returns a structured decision: `outcome`, `confidence` (0 to 1), `reasoning`, `evidence_cited[]`, `recommended_action`, and `customer_message_draft`.
- **FR-7:** The agent must cite specific evidence (tool result IDs) for every claim in its summary.

### 7.3 Decision policy

- **FR-8:** Confidence thresholds are configurable. Defaults:
  - **>= 0.90** and a low-risk action: auto-resolve
  - **0.60 to 0.90:** escalate with a recommendation
  - **< 0.60:** escalate with the evidence file only
- **FR-9:** High-value or high-risk cases always require human approval, regardless of confidence.
- **FR-10:** Fraud-suspected cases are never auto-rejected.

### 7.4 Analyst dashboard

- **FR-11:** Live case queue with status, dispute type, amount, confidence, and age.
- **FR-12:** Case detail view with step-by-step reasoning trace, tool calls, cited evidence, and the draft customer message.
- **FR-13:** Analyst actions: approve, override (with reason), escalate, and edit the customer message.
- **FR-14:** Metrics panel: average resolution time, auto-resolution rate, escalation rate, and override rate.

### 7.5 AI-agnostic model layer

- **FR-15:** All model calls go through a single `LLMProvider` interface (chat plus tool calling).
- **FR-16:** Providers are selected by configuration. The common denominator is the OpenAI-compatible API format.
- **FR-17:** Supported providers:
  - Hosted models (for example Claude) via Cloudflare AI Gateway
  - **On-premise open-weight models** (Llama, Qwen, Mistral) served via vLLM or Ollama
- **FR-18:** The system works with an on-premise model reached over Cloudflare Tunnel, or with everything deployed inside the bank's network.
- **FR-19:** Switching providers requires no code change.

### 7.6 Audit and security

- **FR-20:** Every agent step (prompt, tool call, tool result, decision) is written to an append-only audit log.
- **FR-21:** Analyst actions and overrides are logged with user identity and timestamp.
- **FR-22:** Analyst access is authenticated through Cloudflare Access (Zero Trust).
- **FR-23:** PII is minimized in prompts (masking of account numbers and names where the decision doesn't need them).

---

## 8. Non-Functional Requirements

| Area               | Requirement                                                                                 |
| ------------------ | ------------------------------------------------------------------------------------------- |
| **Performance**    | A routine case completes in under 30 seconds (hosted model); the dashboard updates live.    |
| **Scalability**    | Many cases investigated in parallel via queue consumers.                                    |
| **Portability**    | The same API codebase runs on Cloudflare Workers or on Node inside a bank's infrastructure. |
| **Explainability** | Every decision is traceable to cited evidence.                                              |
| **Reliability**    | Failed jobs retry; cases never get stuck silently (dead-letter handling and status).        |
| **Privacy**        | On-premise mode sends no customer data outside the bank's environment.                      |

---

## 9. System Architecture

```
                 ┌───────────────────────────┐
                 │  Analyst Dashboard         │
                 │  React Router + TanStack   │
                 │  (Orval-generated client)  │
                 └─────────────┬─────────────┘
                               │ HTTPS (Cloudflare Access)
                 ┌─────────────▼─────────────┐
                 │  Hono API (OpenAPI/Zod)    │
                 │  Cloudflare Workers / Node │
                 └───┬─────────┬─────────┬───┘
                     │         │         │
              ┌──────▼───┐ ┌───▼────┐ ┌──▼─────┐
              │ Queues   │ │  D1    │ │  R2    │
              │ (jobs)   │ │ (data) │ │(files) │
              └──────┬───┘ └────────┘ └────────┘
                     │
              ┌──────▼──────────────────┐
              │ Investigation Agent      │
              │ tool loop + decision     │
              └──────┬──────────────────┘
                     │ LLMProvider interface
        ┌────────────┴─────────────┐
 ┌──────▼───────┐          ┌───────▼─────────────┐
 │ AI Gateway → │          │ On-prem model        │
 │ hosted model │          │ (vLLM / Ollama) via  │
 │ (e.g. Claude)│          │ Cloudflare Tunnel    │
 └──────────────┘          └─────────────────────┘
```

**Flow:** dispute submitted → case created in D1 → job enqueued → consumer runs the agent loop → tools read mock bank data → decision and reasoning stored → dashboard updates → analyst approves or auto-resolution applies → audit log written throughout.

---

## 10. Technology Stack

| Layer                | Technology                                                                                                                       |
| -------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| **AI**               | AI-agnostic provider layer; hosted models via Cloudflare AI Gateway; on-premise models (Llama, Qwen, Mistral) via vLLM or Ollama |
| **Backend**          | Hono (TypeScript), `@hono/zod-openapi`, Zod validation                                                                           |
| **Data**             | Cloudflare D1 (with Drizzle), R2 for evidence and case files, KV for caching                                                     |
| **Async processing** | Cloudflare Queues                                                                                                                |
| **Frontend**         | React Router, React, TypeScript, TanStack Query and Table                                                                        |
| **API client**       | Orval (typed client and TanStack Query hooks generated from the OpenAPI spec)                                                    |
| **Security**         | Cloudflare Access, Cloudflare Tunnel, append-only audit log                                                                      |
| **Deploy**           | Wrangler (Cloudflare); Node deployment for on-premise                                                                            |

---

## 11. Data Model (MVP)

| Entity               | Key fields                                                                              |
| -------------------- | --------------------------------------------------------------------------------------- |
| **customers**        | id, name (masked), segment, risk_profile                                                |
| **transactions**     | id, customer_id, amount, currency, merchant_id, channel, status, created_at             |
| **ledger_entries**   | id, transaction_id, account, type (debit or credit), amount, posted_at                  |
| **settlements**      | id, transaction_id, status, settled_at, failure_reason                                  |
| **merchants**        | id, name, category, dispute_rate                                                        |
| **devices**          | id, customer_id, fingerprint, last_seen, geo                                            |
| **disputes** (cases) | id, transaction_id, reason, status, type, created_at, resolved_at                       |
| **investigations**   | id, dispute_id, outcome, confidence, reasoning, model_provider, started_at, finished_at |
| **agent_steps**      | id, investigation_id, step_no, kind (model or tool), input, output, created_at          |
| **analyst_actions**  | id, dispute_id, user, action, reason, created_at                                        |

---

## 12. API Surface (MVP)

| Method | Endpoint                 | Purpose                                          |
| ------ | ------------------------ | ------------------------------------------------ |
| POST   | `/disputes`              | Submit a dispute                                 |
| GET    | `/disputes`              | List cases (filters: status, type)               |
| GET    | `/disputes/:id`          | Case detail with investigation                   |
| GET    | `/disputes/:id/trace`    | Agent reasoning trace                            |
| POST   | `/disputes/:id/approve`  | Approve the agent's recommendation               |
| POST   | `/disputes/:id/override` | Override with a reason                           |
| POST   | `/disputes/:id/escalate` | Escalate to a senior analyst                     |
| GET    | `/metrics`               | Resolution time, auto-resolution rate, and so on |
| GET    | `/config/model`          | Current model provider (read-only in UI)         |

Mock bank tools are internal endpoints or functions the agent calls (`/mock/transactions/:id`, `/mock/ledger/:txId`, and so on).

---

## 13. Success Metrics

| Metric                                | Target (demo)                                                                             |
| ------------------------------------- | ----------------------------------------------------------------------------------------- |
| Average investigation time            | Under 30 seconds (vs. an assumed manual baseline of hours to days)                        |
| Auto-resolution rate on routine cases | 70% or more of seeded routine disputes                                                    |
| Decision accuracy on seeded dataset   | 90% or more match to expected outcome                                                     |
| Evidence citation coverage            | 100% of decisions cite evidence                                                           |
| Provider swap                         | Same case produces a valid result on both hosted and on-premise model with no code change |
| Audit completeness                    | 100% of agent steps logged                                                                |

---

## 14. Demo Plan

1. Show the live queue with seeded cases across all five dispute types.
2. Run a batch: cases process in parallel and statuses update live.
3. Open an auto-resolved **failed transfer**: show the evidence chain and customer message.
4. Open an **escalated unauthorised payment**: show the confidence score, reasoning, and human approval.
5. Switch the model provider from hosted to on-premise via config and re-run a case.
6. Show the audit log and the metrics panel (resolution time vs. manual baseline).

---

## 15. Build Plan (Phases)

| Phase                     | Deliverables                                                                                         |
| ------------------------- | ---------------------------------------------------------------------------------------------------- |
| **1. Foundation**         | Hono API with OpenAPI, D1 schema and seed data, R2 setup, mock bank tools                            |
| **2. Agent**              | `LLMProvider` interface, tool-calling loop, decision schema, Queues integration, confidence policy   |
| **3. Dashboard**          | React Router app, TanStack case queue and detail views, Orval client, analyst actions, metrics       |
| **4. Hardening and demo** | Cloudflare Access, audit log, on-premise model path (Tunnel), seeded demo scenarios, Wrangler deploy |

---

## 16. Production Roadmap (Post-Hackathon)

- Replace mock tools with real core banking, card switch, and settlement integrations.
- Customer-facing dispute intake (app, USSD, WhatsApp, email).
- Model evaluation harness and regression suite across providers.
- Learning from analyst overrides (feedback loop and prompt or policy tuning).
- Fraud-ring detection across linked cases.
- Full on-premise deployment package (containers, Helm).
- Regulatory reporting and retention policies.

---

## 17. Risks and Mitigations

| Risk                                                               | Mitigation                                                                                                        |
| ------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------- |
| Smaller on-premise models are weaker at tool calling and reasoning | Confidence gating and human review; test and document supported models; constrain outputs with structured schemas |
| Incorrect auto-resolution causes financial loss                    | Conservative thresholds, value limits, mandatory approval for high-risk cases, never auto-reject suspected fraud  |
| Model hallucination                                                | Require cited evidence for every claim; validate that cited IDs exist in tool results                             |
| Provider differences in tool-calling formats                       | Single normalized interface (OpenAI-compatible) with adapter tests                                                |
| Prompt injection via dispute notes or merchant data                | Treat all data as untrusted; no tool actions driven by free-text content; output schema validation                |
| Workers constraints (CPU time, no direct TCP)                      | Queues for long jobs; use HTTP-based services; Node deployment path for on-premise                                |
| Hackathon time limits                                              | Tight MVP scope; seeded data; mock tools                                                                          |

---

## 18. Decisions (Previously Open Questions)

### 18.1 On-premise model for the demo

- Candidates: **Qwen3.6** and **gpt-oss**, served via Ollama or vLLM, sized to the demo machine rather than chasing leaderboard leaders.
- Before committing, run the five seeded dispute types through each candidate and pick the one with the most reliable tool calling.
- Smaller open models are less reliable at tool calling than closed frontier models, so the confidence gate and human review stay mandatory in on-premise mode.

### 18.2 Approval thresholds (configurable defaults)

| Condition                                                                                                               | Handling                                   |
| ----------------------------------------------------------------------------------------------------------------------- | ------------------------------------------ |
| Failed transfer with debit, or duplicate charge; confidence >= 0.90; amount at or below the value cap (default ₦50,000) | Auto-resolve                               |
| Unauthorised payment or merchant non-delivery                                                                           | Always human approval                      |
| Any amount above the value cap                                                                                          | Always human approval                      |
| Fraud-flagged cases                                                                                                     | Always human approval; never auto-rejected |

These are demo defaults. A real bank sets its own caps and policies.

### 18.3 Regulatory reference

- CBN revised timelines, effective June 8, 2020: failed on-us ATM transactions reversed instantly (manual reversal within 24 hours if instant reversal fails); not-on-us ATM refunds within 48 hours; disputed or failed PoS and web transactions resolved within 72 hours.
- Source: CBN press release "CBN Revises Timelines for Dispense Errors, Refund Complaints". Some outlets reported different figures for PoS and web refunds, so cite the CBN's own release.
- **Action:** verify against the current Guidelines for the Operation of Electronic Payment Channels before the pitch, as these rules date from 2020.
- Pitch line: "CBN mandates 72-hour resolution of failed PoS and web disputes; our agent resolves routine cases in seconds."

### 18.4 Execute vs. recommend

- The MVP **executes** resolutions against the mock ledger (a reversal or refund entry written to D1) so the demo shows the full loop.
- A config switch enables **recommend-only mode**, the expected starting point for real bank deployments.

### 18.5 Resolution-time baseline

- Use the CBN's 72-hour deadline as the benchmark: "regulatory ceiling: 72 hours; our agent: under 30 seconds."
- Report the agent's own measured time from the demo. Do not cite an invented manual average.
- If a real figure is available from a bank contact, add it alongside the regulatory ceiling.
