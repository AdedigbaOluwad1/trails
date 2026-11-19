# Use cases: six businesses, one investigation engine

Purpose: test whether one lean kernel can serve very different businesses before we change any code. Each section takes a real Nigerian fintech, says what it does, where an investigation sits in its operations, and what the trails configuration for it would be.

How to read this. Two kinds of statement appear and they are kept apart:

- **Sourced** facts about what a company does or what a regulator says. Each has a link at the bottom.
- **Hypothesis** statements about where investigation pain sits inside that company. Nobody at these companies told us this. They are guesses informed by public material, and each one needs a customer conversation before we repeat it as fact.

## Summary

| Business    | What it is                                     | The investigation                                         | Clock                                                          | Auto-resolve candidate                         |
| ----------- | ---------------------------------------------- | --------------------------------------------------------- | -------------------------------------------------------------- | ---------------------------------------------- |
| Paystack    | Payment gateway for merchants                  | Chargeback and fraud claim evidence                       | Hours (NG merchants have 16h to respond, per Paystack support) | Decline with evidence when delivery is proven  |
| Mono        | Open banking: account data and pay-by-bank     | Payment or mandate that did not behave                    | Minutes to days                                                | Explain and retry when the bank was down       |
| Grey        | Cross-border accounts for freelancers and SMEs | Foreign payment sent but not received                     | Days across several hops                                       | Explain with proof when funds are credited     |
| Rise        | Dollar investing app for Nigerians             | Withdrawal or sell order that has not landed              | Days                                                           | Rarely; mostly route to the right team         |
| Interswitch | Switch behind Verve, Quickteller, Arbiter      | Disputed card transaction across issuer, acquirer, switch | Network dispute cycles                                         | Reverse when logs agree; flag chargeback fraud |
| Moniepoint  | POS agents and business banking                | Customer debited, withdrawal failed                       | 24 to 48 working hours (Moniepoint support)                    | Reverse when settlement never happened         |

Together they ask the kernel for: several auth styles, async status that changes over time, cases that span more than one system, regulated data that must be masked, and rules that differ per business. That list drives the architecture.

---

## 1. Paystack: chargeback evidence

**What they do (sourced).** Paystack processes payments for merchants. It has two dispute types, chargebacks and fraud claims. The customer's bank escalates through card-network systems and Nigeria's dispute platforms, and the merchant is told by email, dashboard and webhook (`charge.dispute.create`, with `charge.dispute.remind` every four hours while unresolved). Merchants respond in the dashboard or through a Disputes API. A merchant who does not respond in time is auto-accepted against: the customer is refunded and the merchant loses the funds. Paystack's support article gives 16 hours for Nigerian merchants; an older article said 24, so confirm the current figure.

**Where the pain sits (hypothesis).** The deadline is short and the evidence lives in several places: the transaction, the customer's history, proof of delivery in the merchant's own system, and prior disputes. A person assembling that by hand in a few hours will often not finish, so the default (accept) wins. A merchant with many disputes feels this most.

**Case type: `chargeback_response`.**
Intake: dispute id, transaction reference, amount, reason, deadline. Mapped straight from the `charge.dispute.create` webhook.

| Tool                   | Call                                     | Returns                                          |
| ---------------------- | ---------------------------------------- | ------------------------------------------------ |
| `get_transaction`      | Paystack verify transaction by reference | status, amount, channel, authorization, customer |
| `get_customer_history` | Paystack customer and past transactions  | prior successful payments, prior disputes        |
| `get_dispute`          | Paystack dispute detail                  | reason, status, due date, attachments            |
| `get_order`            | Merchant's own order API                 | order status, delivery confirmation, tracking    |
| `get_delivery_proof`   | Merchant's logistics API                 | delivered timestamp, signature, location         |

**Rules.** Delivered and proof recorded and the customer has paid before: recommend decline, attach cited evidence. No delivery proof: recommend accept. Amount over the merchant's limit: always a person. Hard deadline in the case: anything within 2 hours of it goes to the top of the queue.

**What the business does with the decision.** A webhook to the merchant's backend, which calls the Paystack dispute resolve endpoint with the evidence trails assembled. trails never writes to Paystack.

**Integration notes.** Bearer secret key. Two systems, Paystack and the merchant's own, so one case uses tools from two connections.

## 2. Mono: payments and account links that misbehave

**What they do (sourced).** Mono is Nigerian open banking infrastructure. Connect lets an app link a user's bank account with consent and read financial data. DirectPay collects account-to-account payments ("pay with bank"), and Mono also does direct debit and verification. Flutterwave has acquired Mono per third-party reports. Mono works with Mastercard on pay-by-bank. The CBN approved an open banking framework in August 2025 according to one source; treat that as unconfirmed until we read the circular.

**Where the pain sits (hypothesis).** Mono's customers are developers whose own users complain: a payment was initiated and not credited, an account link keeps asking for re-authentication, a mandate debited when the user says it should not have. Mono support has to look at the payment, the institution's health, webhook delivery and the mandate, and these live in different systems. This is a support-ops use case more than a regulatory one.

**Case type: `payment_not_credited`** (and a second, `mandate_dispute`).
Intake: payment id, customer reference, amount, claimed problem.

| Tool                     | Call                         | Returns                                 |
| ------------------------ | ---------------------------- | --------------------------------------- |
| `get_payment`            | Payment status by id         | state, amount, timestamps, failure code |
| `get_account_link`       | Linked account status        | active, needs re-auth, last sync        |
| `get_institution_status` | Bank uptime and error rate   | up, degraded, down with window          |
| `get_webhook_deliveries` | Delivery log for the payment | attempts, response codes                |
| `get_mandate`            | Mandate record               | status, limits, last debit              |

**Rules.** Payment failed and the bank was down in that window: explain, offer retry, low value, auto-resolve eligible. Payment succeeded but the webhook never reached the client: resolve with delivery proof. Any mandate debit dispute: always a person.

**Integration notes.** Header-based secret key. Some tools return a status that changes (pending to success), so a tool needs a "check again later" capability.

## 3. Grey: the foreign payment that has not arrived

**What they do (sourced).** Grey gives freelancers, remote workers and later SMEs foreign account details in USD, GBP and EUR so they can receive payments from platforms and clients abroad, with virtual cards for spending. It raised a $2M seed in 2022 and has since added business banking for global-facing SMEs.

**Where the pain sits (hypothesis).** "Where is my money" is the classic cross-border ticket. A payment can be sitting at the sender's platform, in transit between banks, held for a compliance check, converted to local currency, or already credited. Support has to trace across those hops and each one has a different owner. Most of these tickets end in an explanation, not a fix, so a fast and accurate explanation is the product.

**Case type: `inbound_payment_missing`.**
Intake: customer, claimed sender, amount, currency, date, any reference the customer has.

| Tool                   | Call                                          | Returns                          |
| ---------------------- | --------------------------------------------- | -------------------------------- |
| `find_inbound_payment` | Search by amount, currency, reference, window | matches with state               |
| `get_compliance_hold`  | Compliance status for the payment             | hold reason, requested documents |
| `get_conversion`       | FX conversion record                          | rate, fee, converted amount      |
| `get_payout_status`    | Naira leg status                              | credited, pending, failed        |
| `get_customer_kyc`     | Verification tier and limits                  | tier, limits, flags              |

**Rules.** Credited: explain with the transaction as cited proof. Held for compliance: always a person, never auto-resolved, and the message must not disclose the reason. No match found: ask for the sender's receipt and escalate. Over a value cap: a person.

**Integration notes.** Several hops means several statuses, so rules need to read tool data directly, for example `get_payout_status.state == "credited"`, not rely on the model's summary.

## 4. Rise: withdrawals and sell orders

**What they do (sourced).** Rise (Risevest) is a Nigerian app for investing in dollar assets such as US stocks. It had a public regulatory episode: the SEC warned against it in January 2025 and reports say it secured a licence in February 2026. It shut its virtual card service in September 2024 citing exchange rates and provider issues.

**Where the pain sits (hypothesis).** A withdrawal passes through a sell order, settlement at a custodian, a currency conversion and a local payout. A customer who sees "pending" for days opens a ticket. Because the company has been under regulatory scrutiny, a decision with an audit trail and cited evidence is worth more here than raw speed. Expect few auto-resolutions and a lot of value in correctly routed, well-documented escalations.

**Case type: `withdrawal_delayed`.**

| Tool                       | Call                        | Returns                        |
| -------------------------- | --------------------------- | ------------------------------ |
| `get_withdrawal`           | Withdrawal request          | amount, state, timestamps      |
| `get_order`                | The sell order behind it    | executed, filled amount, price |
| `get_custodian_settlement` | Custodian settlement status | settled date, failures         |
| `get_fx_applied`           | Conversion applied          | rate, spread, amount out       |
| `get_account_status`       | Account standing            | restrictions, KYC, flags       |

**Rules.** Everything settled and payout within window: explain. Order filled but custodian unsettled: escalate to operations with the cited gap. Account restricted: always a person. This case type has no auto-resolve at launch.

## 5. Interswitch: the card dispute across three parties

**What they do (sourced).** Interswitch is payments infrastructure: the Verve card scheme, Quickteller, and switching between issuers and acquirers. Card disputes in Nigeria run through shared platforms: the Industry Dispute Resolution System run with NIBSS, and Interswitch's own Arbiter, both of which support reversals and settlements. In 2023 TechCabal reported that Interswitch lost about ₦30 billion to chargeback fraud and had recovered over ₦10 billion.

**Where the pain sits (hypothesis).** A single disputed card transaction needs the issuer's response, the acquirer's settlement record, the switch log and the terminal's history. Four teams, four systems. The chargeback fraud story suggests the valuable pattern is across cases, such as the same merchant or terminal appearing repeatedly, not within one case.

**Case type: `card_dispute`.**

| Tool                        | Call                        | Returns                     |
| --------------------------- | --------------------------- | --------------------------- |
| `get_switch_log`            | Transaction log by RRN      | response codes, timings     |
| `get_issuer_response`       | Issuer authorisation record | approved, declined, reason  |
| `get_acquirer_settlement`   | Acquirer settlement         | settled, amount, batch      |
| `get_terminal_history`      | Terminal activity           | recent disputes, error rate |
| `get_merchant_dispute_rate` | Merchant dispute history    | count, ratio, trend         |

**Rules.** Logs agree the debit succeeded and the cash dispense failed: reverse. Merchant or terminal over a dispute-rate threshold: escalate to fraud regardless of the case's own merits. Rules are the place for this pattern, because the model sees one case and the rule reads a rate.

**Integration notes.** Signed requests and token auth are common in switch APIs. The signer must be pluggable, not hardcoded.

## 6. Moniepoint: the agent who was debited and not paid

**What they do (sourced).** Moniepoint runs POS terminals for agents and business banking. Its support pages say a failed withdrawal where the customer was debited is usually reversed automatically within 24 hours, and within 24 to 48 working hours when settlement was received. Agents log a reversal request from the dashboard. Moniepoint also hires dispute resolution officers, so this is human work today.

**Where the pain sits (hypothesis).** This is the shape trails started with: a debit, a failed dispense, a settlement that may or may not have happened. Volume is high and most cases are routine, which makes it the best auto-resolve candidate of the six.

**Case type: `failed_withdrawal`.** Same tools as the current demo: transaction, ledger entries, settlement status, customer history, device and location, related transactions. This is the pack tomorrow's pitch uses.

---

## Beyond fintech

The test of neutrality is whether the same four moves (read records, apply rules, cite evidence, hand off a decision) fit work that has nothing to do with money movement.

| Domain                 | Case                                      | Tools (all read)                           | Rule that matters                                                          |
| ---------------------- | ----------------------------------------- | ------------------------------------------ | -------------------------------------------------------------------------- |
| Telecom and airtime    | Failed airtime or data purchase           | vendor log, subscriber balance, bank debit | The CBN and NCC exposure draft proposes a 30 minute refund (still a draft) |
| Utilities              | Prepaid meter token not delivered         | vending log, meter status, payment record  | Token issued twice means reject                                            |
| E-commerce             | Parcel marked delivered, customer says no | tracking events, courier GPS, order        | Delivered without signature escalates                                      |
| Insurance              | Small motor claim triage                  | policy, claim history, repair estimate     | Over limit or repeat claimant escalates                                    |
| Health insurance (HMO) | Claim against plan limits                 | member plan, provider tariff, claim lines  | Out of tariff flags for review                                             |
| Finance operations     | Expense policy audit                      | expense record, policy, card statement     | Missing receipt escalates                                                  |

## What six businesses ask of the kernel

| Requirement                                                           | Seen in               | Consequence                                                       |
| --------------------------------------------------------------------- | --------------------- | ----------------------------------------------------------------- |
| Bearer, header key, basic, OAuth2 client credentials, request signing | All                   | Auth is a small plugin list, not a field                          |
| Status that changes over time                                         | Mono, Grey, Rise      | A tool call can be repeated, and a case can wait on a tool        |
| Case spans two companies' systems                                     | Paystack, Interswitch | A case type draws tools from several connections                  |
| Intake arrives as a webhook                                           | Paystack, Mono        | Intake accepts mapped webhook payloads, not only our own form     |
| Rules read tool data, not model text                                  | Grey, Interswitch     | The rule language can reference tool responses                    |
| Cross-case patterns                                                   | Interswitch           | Rules can read aggregates from a tool, such as a dispute rate     |
| Some outcomes must never auto-resolve                                 | Grey, Rise, Mono      | Per-outcome "always a person" flag, enforced in code              |
| Regulated personal data                                               | All                   | Masking declared per field, applied before the model and the logs |
| Private networks                                                      | Interswitch, banks    | Reach private APIs through a tunnel, not the public internet      |
| Money in different currencies                                         | Grey, Rise            | Amounts are minor units plus a currency code, never Naira only    |

## To verify before we say these out loud

- The CBN 24 hour figure. For failed NIP transfers, a 2018 circular (as reported) fines banks ₦10,000 per item not reversed within 24 hours of a complaint, so "24-hour reversal rule" is right for transfers. The 2020 circular covers card channels: 24 hours for a manual on-us ATM reversal, 48 hours not-on-us, and 48 or 72 hours for POS and web depending on the report. The 2025 ATM guidelines are a draft.
- Paystack's current Nigerian chargeback response window (16 or 24 hours).
- That Mono is now part of Flutterwave and which of its products are current.
- Whether the SEC licence reports for Rise are final.
- Every "where the pain sits" paragraph above. These are hypotheses.

## Sources

- CBN timelines for failed transactions, 2020: https://nairametrics.com/2020/05/31/just-in-cbn-revises-timelines-for-resolution-of-dispense-errors-refund-complaints
- CBN draft ATM guidelines, October 2025: https://www.thisdaylive.com/2025/10/12/in-a-sweeping-reform-cbn-gives-banks-48-hour-ultimatum-to-refund-failed-atm-transactions/
- CBN and NCC exposure draft on failed airtime and data, 2026: https://www.cbn.gov.ng/Out/2026/CCD/Exposure%20Draft%20of%20CBN_NCC%20Framework%20on%20Failed%20Airtime%20and%20Data%20Purchase%20Transactions%20(2).pdf
- Paystack disputes documentation: https://paystack.com/docs/payments/manage-disputes/
- Paystack chargeback support article: https://support.paystack.com/hc/en-us/articles/360012946200-How-to-resolve-chargebacks
- Paystack guide to disputes at scale: https://paystack.com/blog/business-growth/the-paystack-guide-to-handling-disputes-at-scale
- Mono and Mastercard pay by bank: https://techcabal.com/2024/04/02/mastercards-direct-bank-payment-with-mono-may-boost-the-nigerian-startup-in-its-race-to-profitability/
- Grey seed round: https://techcrunch.com/2022/08/29/nigerias-grey-raises-2m-for-cross-border-payments-play-and-regional-expansion
- Grey business banking: https://techcabal.com/?p=170769
- Rise SEC warning: https://nairametrics.com/2025/01/26/sec-warns-nigerians-against-investing-in-risevest-and-stecs
- Rise SEC licence: https://techcabal.com/2026/02/19/risevest-secures-sec-licence/
- Interswitch chargeback fraud: https://techcabal.com/2023/11/02/interswitch-loses-n30bn-fraud/
- Moniepoint failed withdrawal guidance: https://support.moniepoint.com/topics/pos-terminals-226/withdrawal-card-payment-failed-customer-debited-what-do-i-do-339
