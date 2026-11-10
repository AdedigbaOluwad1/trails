# trails: business model

Labels used throughout: **[sourced]** means a public source says it (listed at the end). **[assumption]** means my estimate, to be replaced with real numbers from pilots. Nothing marked assumption should go in a pitch as fact.

## 1. The problem, in Access's own words

Access's site says: "Develop solutions to problems affecting millions of Africans and identify commercially viable opportunities in markets that remain underserved."

- Problem affecting millions: money that leaves an account and does not arrive, or a charge the customer did not authorise, then days of waiting while a support team opens five internal systems to find out what happened. CBN logged 23,129 consumer complaints in 2025, up 10.53% from 20,925, and ₦19.12bn plus $329.3m was refunded after 18,824 were resolved **[sourced]**.
- Underserved: large banks have in-house dispute ops. The 785 microfinance banks **[sourced, one source says 804]**, wallet providers, PSPs and mid-size fintechs mostly run disputes from spreadsheets, chat and one overworked support lead **[assumption]**. They have the same deadlines and none of the tooling.
- Commercially viable: the regulator now attaches money to slow resolution (section 3), so the buyer has a budget line that is not "nice to have".

## 2. Who pays

| Order | Segment                                                              | Why they buy                                                                                  | Sales motion                              |
| ----- | -------------------------------------------------------------------- | --------------------------------------------------------------------------------------------- | ----------------------------------------- |
| 1     | Mid-size fintechs and PSPs (wallets, payment gateways, card issuers) | Dispute volume outgrew the support team; penalty exposure; fast to integrate (they have APIs) | Founder-led, pilot in 2 weeks             |
| 2     | Microfinance banks and smaller commercial banks                      | Same deadlines, no tooling, no engineers                                                      | Via core-banking or switch partner, packs |
| 3     | Large banks                                                          | Cost per case, audit trail, consistency                                                       | Long cycle, on-prem, security review      |
| 4     | Non-bank operations (logistics claims, insurers, marketplaces)       | Same engine, different case types                                                             | Only after 1 and 2 work                   |

Start with segment 1. Segment 3 is where Access sits and where the rejection came from, and it is the slowest and most procurement-heavy. Do not make it the first revenue plan.

## 3. Why they pay: the regulatory clock

All **[sourced]** unless noted. Read each against the source before putting it on a slide.

- CBN issued 21 penalties of about ₦430M for complaint-handling failures in 2025, and 11 penalties of ₦1.26B for other breaches.
- A directive is reported to fine ₦100,000 per day for complaints unresolved after 72 hours.
- Transfers and POS: 72 hours under the 2020 circular. The 24-hour figure is the on-us ATM manual reversal. Draft 2025 ATM guidelines propose 24h on-us and 48h not-on-us (draft, not final).
- Fraud refunds: a December 2025 framework gives 16 working days.
- CBN/NCC exposure draft: 30-minute refund for failed airtime and data (draft).

The pitch is not "AI". It is "every case that sits past the window costs you ₦100,000 a day, and trails reads the evidence in seconds and tells your analyst what to do with the proof attached".

ROI arithmetic **[assumption on price, sourced on fine]**: at ₦1,000 per case, one day of one fine (₦100,000) pays for 100 cases. A customer with 2,000 disputes a month pays about ₦2M a month and avoids even a single multi-day breach.

## 4. What is sold

One product, three layers of value:

1. **Investigate**: the agent calls the customer's read APIs, builds the evidence, recommends a disposition with confidence.
2. **Decide**: the deterministic policy engine and rules, not the model, set the disposition. Analysts approve, or auto-resolve under thresholds the customer owns.
3. **Prove**: the hash-chained audit log, evidence citations, and exportable case files for regulators and card schemes.

The third layer is what a regulated buyer cannot easily build and is the real moat. The model is replaceable (hosted or on-prem).

## 5. Pricing

Benchmark **[sourced]**: Intercom's Fin charges $0.99 per outcome, where outcomes include resolutions, handoffs and disqualifications. Complaints exist about "assumed resolution" billing and some plans carry a minimum monthly commitment. A reported $0.59 rate above 10,000 resolutions a month is unverified. Chargebacks911 publishes no rate card (quote-based); a competitor reportedly charges 25% of recovered revenue.

Lessons: price per outcome is accepted in this market; do not bill for cases the customer did not get value from; avoid ambiguous "assumed" outcomes.

Proposed structure **[assumption, all numbers placeholders]**:

| Plan       | Fee                                                                                              | For                    |
| ---------- | ------------------------------------------------------------------------------------------------ | ---------------------- |
| Pilot      | Free for 30 days or 200 cases, read-only, shadow mode (recommend only)                           | Everyone               |
| Starter    | Platform fee ₦150,000 per month, includes 300 cases, then ₦700 per investigated case             | Small fintechs, MFBs   |
| Growth     | ₦600,000 per month, includes 2,000 cases, then ₦450 per case, custom rules, replay and simulator | Mid-size fintechs/PSPs |
| Enterprise | Annual contract, on-prem or private cloud, SLAs, security review, per-case floor                 | Banks                  |

Billing unit: a case that reaches a recorded disposition with an audit trail ("investigated case"), including escalations, because an escalation with the evidence pre-assembled still saves analyst time. Not billed: cases that error out, cases the customer reopens within 7 days because the agent was wrong (credit them back).

Exchange rate for any dollar comparison: assume about ₦1,500 per $1 **[assumption, check the current rate]**. So ₦700 is roughly $0.47 and ₦450 roughly $0.30, below Intercom's $0.99 because the cost of a human analyst case in Nigeria is lower than in the US **[assumption]**.

## 6. Unit economics

Everything here is **[assumption]** until measured by `pnpm eval` and the pilot.

Cost per investigated case:

| Item                                                                            | Estimate per case                 |
| ------------------------------------------------------------------------------- | --------------------------------- |
| LLM tokens (about 6 to 10 tool turns, 20k to 40k input tokens, 2k to 4k output) | $0.02 to $0.10 depending on model |
| Cloudflare Workers, D1, R2, Queues                                              | well under $0.01                  |
| Customer's API calls (their cost, not ours)                                     | not ours                          |

Gross margin at ₦450 to ₦700 per case is high on paper (above 80%) **[assumption]**. The real costs are people: integration work per customer (mapping their read APIs into tools) and support. That is why the roadmap matters: tools-as-data and packs turn integration from engineering into configuration.

Sensitivity to check before trusting any of this:

- If the model needs 3x the tokens (long evidence, retries), per-case cost rises to $0.06 to $0.30, still under price at Growth tier but tight at the margin.
- If the integration takes 2 engineer-weeks per customer, a ₦150,000 per month Starter plan takes over a year to pay back that time. Starter must be self-serve or packs-based, or priced higher.
- On-prem models (Qwen via Ollama/vLLM) remove token cost but add GPU and deployment cost that falls on the customer or on a higher Enterprise fee.

## 7. Go to market

1. **Pick one wedge**: failed withdrawal and transfer reversals (clear rule, clear timer, clear tools: status lookup, ledger, switch response). It is the case type where the 72-hour window is unambiguous.
2. **Shadow-mode pilot** with one fintech and one MFB: read-only credentials, agent recommends, analyst decides, you report agreement rate and time saved after 30 days. Shadow mode removes the trust objection.
3. **Packs**: after the first two pilots, package the integration as a pack (for example "NIP transfer reversal", "card chargeback") so the third customer is configuration, not code.
4. **Proof assets**: the replay/simulator (M5) lets a prospect run their last month of cases through trails before paying. This is the strongest demo for a skeptical buyer.
5. **Channels**: core-banking vendors, switches and fintech infrastructure providers who already hold the integrations MFBs use.

The cold email to Access should be reframed: not "the judges were wrong", but one specific claim, one number from a pilot when you have it, and the 72-hour framing.

## 8. Risks and what to do about them

| Risk                                                                           | Mitigation                                                                                                                                                                                                                                                                                                                                                                                        |
| ------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Customers will not give API access to a young vendor                           | Read-only, scoped credentials, shadow mode first, signed audit log, on-prem option                                                                                                                                                                                                                                                                                                                |
| Data protection: customer data crosses borders when the model is hosted abroad | NDPA sections 41 to 43 and the GAID 2025 allow transfer with an adequacy finding, an approved instrument, or another lawful basis; commentators say the NDPC's instrument issuance still has gaps, and one source says the US is not recognised as adequate **[sourced]**. Offer in-country or on-prem inference, mask PII before it reaches any model (already a project rule), get legal review |
| The model is wrong on a dispute                                                | Policy engine decides, model only gathers; confidence thresholds; analyst approval by default; replay before enabling auto-resolve                                                                                                                                                                                                                                                                |
| Regulatory rules change (draft ATM rules, 30-minute refund draft)              | Rules are data (versioned JSON), so a rule change is a config release, not a code release                                                                                                                                                                                                                                                                                                         |
| Sales cycles with banks are long                                               | Start with fintechs and MFBs, keep banks as segment 3                                                                                                                                                                                                                                                                                                                                             |
| Big vendors (existing case-management and chargeback tools) add AI             | Compete on the audit trail, speed of integration and local rules, not on the model                                                                                                                                                                                                                                                                                                                |
| Per-case revenue is small, so volume or platform fee must carry it             | Platform fee as floor; target customers with at least a few hundred disputes a month                                                                                                                                                                                                                                                                                                              |
| Access branding and name in the product                                        | The repo and UI currently use Access colours as a prototype; swap to neutral branding before showing any other customer, and keep the "not an official Access product" line                                                                                                                                                                                                                       |

## 9. What to measure first (turns assumptions into facts)

1. Agreement rate between agent recommendation and analyst decision, per case type.
2. Median time from case open to recommendation, against the customer's current median.
3. Cases that would have breached the window without the agent.
4. Cost per case (tokens plus infrastructure) from real runs.
5. Integration hours per customer.

Two paying pilots with these five numbers is a better fundraising and pitch asset than any projection in this file.

## 10. Open decisions for the founder

- Per-case versus platform fee as the main lever (this draft keeps both).
- Whether to sell to banks at all in year one.
- Whether on-prem is a product tier or a services project (it drives cost).
- Final product name and branding if Access is not the first customer.

## Sources

- CBN 2025 annual report figures (complaints, penalties, refunds), via Nairametrics.
- 72-hour and 24-hour rules: CBN 2020 circular via Nairametrics; draft 2025 ATM guidelines; December 2025 fraud-refund framework via TechCabal; CBN/NCC exposure draft on 30-minute refunds. The ₦100,000 per day fine is a reported directive, not verified against a primary text.
- Intercom Fin pricing: Intercom help-center material and user complaints; the $0.59 rate is unverified.
- Chargebacks911 pricing: no published rate card; competitor 25% claim is a vendor-reported figure.
- Microfinance bank counts: Premium Times, Guardian, Leadership (46 licences revoked effective 1 July 2026; 831 to 785; one commentator cited 804).
- NDPA cross-border rules: Afriwise, ITIF, Mondaq, ALN, KPMG summary; read the Act (Part VIII) and the GAID 2025 for the primary text.
- Earlier sources for individual fintechs are in `USE-CASES.md`.
