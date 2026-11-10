# TASKS: overview

The full text of each task, with its "Do" and "Done when", lives in one file per person. Tick boxes there, not here. This file is the map: who owns what, the order of attack, and what to cut.

| Person | Role                                                 | Branch                      | Task file              |
| ------ | ---------------------------------------------------- | --------------------------- | ---------------------- |
| Dara   | Kernel and technical lead, frontend quality control  | `feat/kernel`               | `docs/tasks/dara.md`   |
| Yasir  | Ledger, resolution actions, roles and platform plane | `feat/ledger-actions-roles` | `docs/tasks/yasir.md`  |
| Ridwan | Web console                                          | `feat/web-console`          | `docs/tasks/ridwan.md` |

The first task list, from the hackathon build, is kept as `docs/TASKS-V1.md`.

What trails is, in full, is in `docs/TRAILS.md`. How it is built is in `docs/ARCHITECTURE.md`. How to branch, commit and open a pull request is in `CONTRIBUTING.md`.

## All tasks

| ID   | Task                                         | Owner  | Size | Depends on               |
| ---- | -------------------------------------------- | ------ | ---- | ------------------------ |
| C01  | Platform checks                              | Yasir  | S    | none                     |
| C02  | Schema and migration                         | Dara   | M    | none                     |
| C03  | Contract schemas                             | Dara   | M    | C02                      |
| C04  | Permission set and guard types               | Yasir  | S    | C03                      |
| C05  | Mock API for the web track                   | Ridwan | S    | C03                      |
| K01  | Workspace scope in repositories              | Dara   | L    | C02, C03                 |
| K02  | Connections and secrets                      | Dara   | M    | K01                      |
| K03  | Tool definitions as data                     | Dara   | M    | K01                      |
| K04  | Tool gateway pipeline                        | Dara   | L    | K02, K03                 |
| K05  | Generic agent loop and prompt composer       | Dara   | L    | K04                      |
| K06  | Evidence validator, tightened                | Dara   | M    | K05                      |
| K07  | Rule evaluator and guardrails                | Dara   | L    | K05                      |
| K08  | Case types and versions                      | Dara   | M    | K07                      |
| K09  | Demo bank API and demo pack                  | Dara   | L    | K03, K08                 |
| K10  | Eval parity                                  | Dara   | M    | K09                      |
| K11  | Tool health prober                           | Dara   | M    | K04                      |
| K12  | Simulator and replay                         | Dara   | M    | K07, K08                 |
| K13  | Authoring helpers                            | Dara   | M    | K04                      |
| L01  | Canonical encoding and hashing               | Yasir  | M    | none                     |
| L02  | Merkle tree and inclusion proofs             | Yasir  | M    | L01                      |
| L03  | Block sealing and signing                    | Yasir  | M    | L02, C01                 |
| L04  | Offline verifier                             | Yasir  | M    | L03                      |
| L05  | Ledger writer                                | Yasir  | L    | L01, C02, K01            |
| L06  | Sealer job                                   | Yasir  | M    | L03, L05                 |
| L07  | Verify endpoint and proof bundle             | Yasir  | M    | L05, L06                 |
| L08  | Anchors                                      | Yasir  | M    | L06, I03                 |
| X01  | Action definitions and params binding        | Yasir  | M    | K08, C03                 |
| X02  | Executor and state machine                   | Yasir  | L    | X01, L05                 |
| X03  | Safety controls                              | Yasir  | M    | X02                      |
| X04  | Approval queue API                           | Yasir  | M    | X02, R03                 |
| X05  | Delivery and confirmation                    | Yasir  | M    | X02, I03                 |
| R01  | Two guards and route groups                  | Yasir  | M    | C04, K01                 |
| R02  | Platform sign-in with MFA                    | Yasir  | M    | R01                      |
| R03  | Permission enforcement and field-level views | Yasir  | M    | C04, K01                 |
| R04  | Aggregate metrics tables                     | Yasir  | M    | K01                      |
| R05  | Tenant onboarding and suspension             | Yasir  | M    | R01, R04                 |
| R06  | Break glass                                  | Yasir  | S    | R03, L05                 |
| R07  | Safety switches with two admins              | Yasir  | S    | X03, R03                 |
| I01  | API keys and idempotent case creation        | Dara   | M    | K08                      |
| I02  | Intake mapping                               | Dara   | M    | I01                      |
| I03  | Outbound webhooks                            | Yasir  | M    | K08, C02                 |
| I04  | Packs                                        | Dara   | S    | K09                      |
| W01  | Role-aware shell                             | Ridwan | M    | C04, C05                 |
| W02  | Tools screens                                | Ridwan | L    | C05                      |
| W03  | Connections screen                           | Ridwan | S    | C05                      |
| W04  | Case types and rules editor                  | Ridwan | L    | C05                      |
| W05  | Cases and case detail, updated               | Ridwan | M    | C05                      |
| W06  | Approval queue                               | Ridwan | M    | C05                      |
| W07  | Ledger and audit screen                      | Ridwan | M    | C05                      |
| W08  | Safety and settings                          | Ridwan | M    | C05                      |
| W09  | Platform console                             | Ridwan | M    | C05                      |
| W10  | Swap mocks for the real API                  | Ridwan | M    | K and R endpoints merged |
| Z01  | End-to-end run                               | Dara   | M    |                          |
| Z02  | Tamper demo                                  | Yasir  | S    |                          |
| Z03  | Security and role tests sweep, backend half  | Yasir  | M    |                          |
| Z04  | README and env examples                      | Ridwan | S    |                          |
| Z05  | Deploy                                       | Dara   | M    |                          |
| Z03F | Security and role tests sweep, frontend half | Ridwan | S    | W10                      |

## Cut list, in order, if time runs short

1. M5 proof against a provider sandbox (not in this list on purpose, it needs outside keys)
2. K13 authoring helpers
3. I04 extra packs
4. Public timestamp anchor and write-once R2 anchor (webhook anchor stays)
5. K12 simulator UI (keep the API)
6. R07 two-admin confirmation

Never cut: K01 to K10, L01 to L07, X01 to X04, R01 to R05, Z01 to Z03.

## Order of attack

- **Minute 0 to 45:** C01 to C05 together. Yasir takes C01 and C04, Dara takes C02 and C03, Ridwan takes C05.
- **Dara:** K01 to K10, then I01, I02, K11, K12, I04, K13. Reviews Yasir's pull requests on the contracts and the kernel seams, and runs the frontend gates.
- **Yasir:** L01 to L04 (no dependencies), then L05 after K01, then L06, L07, X01 to X05, R01 to R07, I03, L08.
- **Ridwan:** W01 to W09 on mocks, then W10 as endpoints land. Gates G1 to G6 with Dara.
- **Last two hours:** Z01 to Z05, all three. Ridwan takes Z04 and the frontend half of Z03. Dara takes Z01. Yasir takes Z02 and the backend half of Z03.

## Load check

Yasir's track is the largest: ledger, actions, roles and webhooks are about half of the backend work. Dara is also the review point for everyone, so kernel work will be interrupted. If either falls behind by midday:

- Ridwan, once his screens are on mocks, picks up R04 (metrics tables) and R06 (break glass) from Yasir, since both sit close to the web work.
- Dara hands I01 and I02 to Yasir only if the kernel is already green, never before.
- The cut list above applies in the stated order.
