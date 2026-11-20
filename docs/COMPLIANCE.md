# Data protection and compliance brief

Task G04 in `docs/GRAND.md`. Written 19 November 2026 for a compliance head or data protection officer at a licensed fintech. It says who is responsible for what when trails runs, what trails does to keep decisions lawful, and gives a data protection impact assessment (DPIA) the tenant can fill in.

This is not legal advice. Where a line interprets the law rather than quoting it, it says **Verify with counsel**.

## Sources checked

| Source                                                                                                                                           | What we read                                                                             | Where                                                                                                                                   | Checked          |
| ------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- | ---------------- |
| Nigeria Data Protection Act, 2023 (Act No. 37), Federal Republic of Nigeria Official Gazette No. 119, Vol. 110, 1 July 2023                      | Sections 25, 28, 29, 37, 40, 41, 43 and the definitions                                  | Gazette copy published by the Nigerian Communications Commission: https://ncc.gov.ng/media/801/view                                     | 19 November 2026 |
| NDP Act General Application and Implementation Directive (GAID) 2025                                                                             | Not read. Listed because it is the Commission's current implementing guidance            | https://ndpc.gov.ng/wp-content/uploads/2025/07/NDP-ACT-GAID-2025-MARCH-20TH.pdf                                                         | Not checked      |
| Money Laundering (Prevention and Prohibition) Act, 2022 (Act No. 14), Federal Republic of Nigeria Official Gazette No. 90, Vol. 109, 13 May 2022 | Sections 7 and 19, in the gazette text                                                   | Gazette copy hosted by LawPadi: https://lawpadi.com/wp-content/uploads/2023/03/Money-Laundering-Prevention-and-Prohibition-Act-2022.pdf | 20 November 2026 |
| PCI Data Security Standard                                                                                                                       | Not quoted. The card position below is a design statement, not a reading of the standard | https://www.pcisecuritystandards.org                                                                                                    | Not checked      |

The Act replaces the Nigeria Data Protection Regulation 2019 as the primary law; this brief cites the Act, not the Regulation.

## Who is responsible

The Act defines a data controller as the body that "determines the purposes and means of processing of personal data", and a data processor as one that "processes personal data on behalf of or at the direction of a data controller" (definitions, Act No. 37 of 2023).

| Shape                                                  | Data controller | trails, the company                                                                     | Notes                                                                                                                                                                                                                                                     |
| ------------------------------------------------------ | --------------- | --------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Self-hosted (the default for regulated tenants, D-127) | The tenant      | A software supplier. In normal operation trails, the company, receives no personal data | During a break-glass grant (tenant-granted, time-boxed, case-scoped, logged in the tenant's ledger) a trails operator reads one named case at the tenant's direction, which makes trails a processor for that read. **Verify with counsel**               |
| Hosted                                                 | The tenant      | Processor. trails stores masked case data on infrastructure it operates                 | Section 29(1) requires the tenant to ensure a processor "complies with the principles and obligations set out in this Act as applicable to the data controller". The hosted contract needs a processing agreement that covers it. **Verify with counsel** |

## Lawful basis

Section 25(1) lists the bases. The ones that fit dispute investigation are that processing is necessary "for the performance of a contract to which the data subject is a party" (25(1)(b)(i)), "for compliance with a legal obligation" (25(1)(b)(ii)), or for "the legitimate interests pursued by the data controller" (25(1)(b)(v)), the last limited by section 25(2). The tenant chooses and records its basis. Investigating a customer's own complaint about a payment on the tenant's service most likely rests on the contract, and on the legal obligations that require complaints to be handled. **Verify with counsel**

## Decisions about a customer

Section 37(1): "A data subject shall have the right not to be subject to a decision based solely on automated processing of personal data, including profiling, which produces legal or similar significant effects concerning the data subject." Section 37(3) requires measures that include the rights to "obtain human intervention", "express the data subject's point of view" and "contest the decision".

What trails does:

- **trails never decides against a customer on its own.** Every case type outcome carries an `adverse` flag, unset counts as adverse, and a code guardrail sends any adverse outcome to a person, whatever the rules say (D-129, G12). The test is in `apps/api/src/rules/rules.test.ts` and `apps/api/src/agent/disputeFlow.test.ts`.
- **What trails may do automatically** is resolve in the customer's favour (a reversal, a refund, a credit), within the tenant's caps, after shadow mode, and only for outcomes the tenant marked auto-eligible. Whether a favourable automated outcome has a "significant effect" needing section 37 measures is a question for the tenant. **Verify with counsel**
- **Human intervention and contest.** Analysts can override any decision with a reason (logged to the ledger). The customer's channel to contest is the tenant's own helpdesk.

## Tipping off

Section 19(1)(a) of the Money Laundering (Prevention and Prohibition) Act, 2022 ("Other offences") makes it an offence for anyone who, "being a director or employee of a financial institution warns or in any other way intimates the owner of the funds involved in the transaction referred to in section 7 of this Act about the report he is required to make or the action taken on it". Section 7 is "Suspicious transaction reporting". Under section 19(2)(a) the offence carries, on conviction, "a fine of at least N10,000,000 or imprisonment for a term of at least two years", and section 19(3) allows a ban from the profession. Read in the gazette text on 20 November 2026.

Whether a particular compliance hold falls within section 7 depends on why the funds are held; trails treats every hold its case type marks as sensitive as if it does. **Verify with counsel**

What trails does (D-130, G13): a case type names the facts that mark a compliance hold. A matching case goes to a compliance queue, and anyone without the `cases.view_sensitive` permission, including support, sees only a neutral status and a neutral drafted reply. The model's text, the evidence and staff notes are withheld from them, and every outbound webhook about the case carries only `{"status": "under_review"}`. Tests: `apps/api/src/routes/caseView.test.ts`, "sensitive cases".

## Cross-border transfer

Section 41(1): a controller or processor "shall not transfer or permit personal data to be transferred from Nigeria to another country" unless the recipient offers an adequate level of protection or a condition in section 43 applies. Section 41(2) requires the basis for each transfer to be recorded.

| Shape                                             | Position                                                                                                                                                                                        |
| ------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Self-hosted, sealed (`TRAILS_MODE=sealed`, D-135) | No transfer by trails. Case data, the model and the ledger stay in the tenant's network; the model cannot reach the internet, and egress outside the tenant network is refused in code          |
| Hosted, on-premise model                          | Masked case data is stored on Cloudflare's network. Where it is stored and whether that is a transfer under section 41 depends on the account's data location settings. **Verify with counsel** |
| Hosted, hosted model                              | Masked prompts go to a model provider, which is likely a transfer. It needs a section 41 or 43 basis recorded by the tenant before use. **Verify with counsel**                                 |

## Breach notification

Section 40(1) requires a processor, "on becoming aware of the breach", to notify the controller that engaged it. Section 40(2) requires the controller to notify the Commission "within 72 hours of becoming aware of a breach which is likely to result in a risk to the rights and freedoms of individuals".

- Self-hosted: the tenant runs the system and detects and reports breaches itself; trails, the company, would notify the tenant of a vulnerability in the software as a supplier.
- Hosted: trails, as processor, notifies the tenant without delay so the tenant can meet its 72 hours.

## Card data

- trails never needs a full card number. Card fields are masked to the last four digits by the gateway before anything is stored, shown or sent to a model, and fields a tool does not document are dropped (D-140).
- A test feeds a full card number in a documented and an undocumented field and checks that no stored step, ledger entry or action contains it (`apps/api/src/packs/issuedCard.test.ts`).
- Whether this keeps trails out of the tenant's PCI DSS cardholder data environment is for the tenant's qualified security assessor. **Verify with counsel and the QSA**

## Retention

- trails does not yet delete case data on a schedule. Masked tool responses are kept so that rule changes can be replayed against past cases. A retention period per workspace is an open decision (`docs/TRAILS.md`, open question 3); until it ships, the tenant's own retention process applies to the database. **Planned**
- The ledger is append-only and keeps hashes of every step. Deleting case content leaves hashes that prove something happened without holding the content. How this interacts with erasure requests is for the tenant. **Verify with counsel**

## DPIA starter

Section 28(1) requires a "data privacy impact assessment" before processing that "may likely result in high risk to the rights and freedoms of a data subject". Section 28(2) requires consulting the Commission if the assessment still shows high risk. The tenant fills in the bracketed parts; everything else is pre-filled from `docs/THREAT-MODEL.md`.

### 1. Purpose

[Tenant name] uses trails to investigate customer disputes about payments on its own systems: [list case types, for example failed transfers, deposits not credited, disputed card charges]. trails reads the tenant's own records through read-only lookups, proposes an outcome with cited evidence, and applies the tenant's rules. People approve anything that moves money, and every outcome against a customer.

### 2. Data

| Category         | Examples                                                 | Where it comes from     | Masked before storage or model?                         |
| ---------------- | -------------------------------------------------------- | ----------------------- | ------------------------------------------------------- |
| Identifiers      | Customer id, account or wallet id, transaction reference | Intake, tenant APIs     | References kept; account numbers masked per field       |
| Names            | Counterparty or recipient name                           | Tenant APIs             | Masked to first name and initial where the tool says so |
| Card data        | Last four digits only                                    | Tenant's card processor | Yes, always                                             |
| Transaction data | Amounts, times, statuses, merchant                       | Tenant APIs             | No (needed to decide)                                   |
| Free text        | What the customer told support                           | Intake                  | Kept, and always treated as untrusted                   |
| Compliance flags | Hold class (for example "compliance")                    | Tenant screening API    | Visible only to holders of `cases.view_sensitive`       |

[Add any special categories the tenant's tools return. trails' packs request none.]

### 3. Necessity and proportionality

- Each lookup is bound to the case's own customer and transaction; the model cannot ask about anyone else (law 6, `apps/api/src/gateway/inputs.ts`).
- Lookups only read (law 1).
- Only fields a tool documents are kept; everything else is dropped.
- [Retention period chosen by the tenant, how it is enforced on the trails database today, and why.]

### 4. Risks and mitigations

| Risk                                                       | Mitigation                                                                       | Evidence                                                    | Residual                                                             |
| ---------------------------------------------------------- | -------------------------------------------------------------------------------- | ----------------------------------------------------------- | -------------------------------------------------------------------- |
| A customer is decided against with no person involved      | Adverse outcomes always go to a person                                           | D-129, `rules.test.ts`                                      | None known                                                           |
| A compliance hold is revealed to the customer              | Sensitive cases are neutral for support and in webhooks                          | D-130, `caseView.test.ts`                                   | Staff with database access can read it                               |
| Prompt injection makes the model fetch other people's data | Bound inputs, read-only tools, untrusted wrapping                                | `agent/injection.test.ts`, `docs/research/INJECTION-RUN.md` | A model can still propose a wrong outcome; rules and people catch it |
| Data leaves Nigeria                                        | Sealed self-hosted mode refuses egress outside the tenant network                | D-135, `security/egress.test.ts`                            | Hosted shapes need a section 41 basis                                |
| Card numbers are stored                                    | Masked to last four at the gateway; undocumented fields dropped                  | D-140, `issuedCard.test.ts`                                 | None known                                                           |
| A trails operator reads tenant data                        | The platform plane reads counters only; break-glass is tenant-granted and logged | `routes/platform.test.ts`, `routes/breakGlass.test.ts`      | In the hosted shape, infrastructure access remains                   |
| Records are altered after the fact                         | Hash-linked, signed ledger with external anchors and an offline verifier         | `apps/api/src/ledger/`                                      | Whoever holds the signing key can append                             |
| [Tenant-specific risk]                                     | [Mitigation]                                                                     | [Evidence]                                                  | [Residual]                                                           |

### 5. Outcome

- [ ] Residual risk is acceptable without consulting the Commission.
- [ ] Residual risk is high; consult the Commission under section 28(2) before go-live.

Signed: [DPO name, date]
