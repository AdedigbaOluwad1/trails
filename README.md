# trails

trails investigates disputed and failed transactions for a business, using the read APIs the business already has. It works out what happened, cites the evidence it found, lets deterministic rules decide what happens next, and records every step in a ledger that anyone can verify.

A business connects its read APIs once and describes what each one returns. It defines a case type: what a case looks like, which tools an investigator may use, what outcomes are possible, and the rules that decide when a person must look. trails then runs an AI investigator on every case. The model proposes a decision. The rules, not the model, decide the disposition.

The AI layer is not tied to one model. It talks to any OpenAI-compatible endpoint, so you can use a hosted model or run a model on your own hardware.

## How it works

1. A case arrives through the API, a mapped provider webhook, a form or a CSV.
2. The investigator calls the business's read tools through a gateway that only reads, masks personal data and wraps everything the model sees as untrusted.
3. The model submits a decision with an outcome, a confidence and cited evidence. Evidence that cannot be checked sends the case to a person.
4. Rules decide whether the case can be resolved automatically or needs a person.
5. Where an outcome needs something done, such as a reversal, trails produces an action. A person approves it (or, if the business allows, it runs automatically inside strict limits) and it is delivered to the business's own system by signed webhook. A read tool then confirms the change.
6. Every step is written to a hash-linked, signed ledger whose heads are sent outside the system, so tampering is detectable and an auditor can check a case offline.

```mermaid
flowchart LR
  subgraph Client["The business"]
    SYS["Its own systems<br/>(read APIs, action webhook)"]
  end
  subgraph Trails["trails (one Cloudflare Worker)"]
    API["API and dashboard host"]
    Q["Investigation queue"]
    AGENT["Agent loop and rules"]
    GW["Tool gateway<br/>read only, masked"]
    LEDGER["Ledger and sealer"]
  end
  DB[("D1, KV, R2")]
  MODEL["Model<br/>hosted or on-premise"]
  OPS["Platform operator"]
  STAFF["Workspace staff"]

  SYS -- "case (API key, webhook)" --> API
  API --> Q --> AGENT
  AGENT --> GW -- "GET only" --> SYS
  AGENT <--> MODEL
  AGENT --> LEDGER
  API <--> DB
  LEDGER --> DB
  STAFF -- "review and approve" --> API
  API -- "signed action" --> SYS
  OPS -- "tenants, health" --> API
  LEDGER -- "block hashes" --> ANCHOR["External anchor"]
```

Rules that always apply:

- Tools can only read. The model cannot trigger an action.
- Free text from customers, merchants and tool output is untrusted and never treated as an instruction.
- Money is integer minor units, never floats.
- Personal data is masked before it reaches a model or a log.
- The ledger is append-only. It is tamper-evident with external anchors. It is not a blockchain and does not claim to be unbreakable.
- Auto-resolve and auto-execution are off until a business turns them on, and shadow mode comes first.

## Roles

| Role              | Where    | What they do                                                                         |
| ----------------- | -------- | ------------------------------------------------------------------------------------ |
| Platform operator | Platform | Runs the service, onboards tenants, watches health and usage. Cannot see tenant data |
| Admin             | Tenant   | Configures tools, case types, rules, members, keys and safety switches               |
| Analyst           | Tenant   | Works cases, approves or rejects actions, overrides decisions                        |
| Support           | Tenant   | Sees case status and outcomes to answer customers. No evidence, no decisions         |

## Status

trails is built and deployed from `main` to Cloudflare Workers behind Cloudflare Access. What it does today:

- Tools and case types are data. A business describes its read APIs, defines case types with intake fields, outcomes and rules, and imports ready-made packs.
- Cases arrive through the API, mapped provider webhooks or CSV import, and an agent investigates each one with cited evidence.
- A rule evaluator decides the disposition. Resolution actions go through approval, shadow mode, caps and a kill switch, and are delivered by signed webhook.
- Every step is written to a signed, hash-linked ledger with external anchors and an offline verifier.
- Workspaces are isolated. The four roles (platform operator, admin, analyst and support) and the platform console are in place, with authenticator-app sign-in and recovery codes for admins and operators.
- The AI layer works with hosted models or a model you run yourself.
- Ready-made packs cover failed withdrawals, payments not credited, chargeback responses, on-chain deposits and withdrawals, transfers between customers on one ledger, and disputed charges on issued cards.
- trails never decides against a customer on its own: outcomes marked adverse always go to a person. Compliance holds show only a neutral status to anyone without permission, including in outbound webhooks.
- Disputes that need another bank become tracked inquiries: trails drafts them from case fields, a person records the answer, and the investigation continues with it.
- Analysts see evidence as labelled facts, a timeline of where the money went, and every step as a sentence. Support sees where a case is, a reply to send and the deadline. Raw payloads are for admins only.
- Model-written text cannot carry links, and prompt injection is tested on every build and against a local model (`docs/research/INJECTION-RUN.md`).
- Sealed mode (`TRAILS_MODE=sealed`) keeps tools, actions and the model inside the tenant network, in code. The self-hosted container and its network setup are planned.

A recorded end-to-end run on the deployed instance is still to do. The full description of the product is in the documentation below.

## Stack

- API: Hono and Zod OpenAPI on Cloudflare Workers
- Data: D1 (Drizzle), R2, KV, Queues
- Web: React Router (SPA mode), TanStack Query and Table, Orval, Tailwind CSS
- Icons: Hugeicons through Iconify
- Tooling: pnpm workspaces, Turborepo, TypeScript, Vitest, ESLint, Wrangler

## Repository layout

```
apps/api/         Worker: API, queue consumer, static asset host
apps/web/         Dashboard (React Router SPA)
packages/shared/  Enums, constants and money helpers shared by both apps
```

## Documentation

| Document                                           | What it covers                                                        |
| -------------------------------------------------- | --------------------------------------------------------------------- |
| [`docs/TRAILS.md`](docs/TRAILS.md)                 | What trails is and does, in full. The source of truth                 |
| [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md)     | Components, schemas, diagrams, milestones                             |
| [`docs/USE-CASES.md`](docs/USE-CASES.md)           | The six businesses the design is tested against                       |
| [`docs/BUSINESS-MODEL.md`](docs/BUSINESS-MODEL.md) | Customers, pricing, economics, risks                                  |
| [`docs/DECISIONS.md`](docs/DECISIONS.md)           | Deliberate choices and deviations, with reasons                       |
| [`docs/THREAT-MODEL.md`](docs/THREAT-MODEL.md)     | Assets, network paths, threats and their controls                     |
| [`docs/COMPLIANCE.md`](docs/COMPLIANCE.md)         | Data protection roles, automated decisions, transfers, a DPIA starter |
| [`docs/research/`](docs/research/)                 | Public sizing figures and the prompt-injection run                    |

## Product documentation

The product documentation for customers lives in `apps/docs` and is built with Mintlify. It has guides and an API reference generated from `openapi.json`. Run `pnpm docs:dev` to preview it locally. After changing an API route, run `pnpm openapi:export` and `pnpm docs:sync` so the reference stays current. To publish it, connect the repository in the Mintlify dashboard and set the docs directory to `apps/docs`.

## Contributing

Branches, commit messages, pull requests and formatting are in [`CONTRIBUTING.md`](CONTRIBUTING.md). Read it before your first commit.

## Design system

The interface is built from one design system, documented as a gallery inside the app. Run `pnpm dev` and open http://localhost:5174/design for tokens, components and patterns in light and dark, `/brand` for the mark and lockup, and `/charts` for the chart styles. These routes only exist in development.

- Colours, type, radius and motion live in `apps/web/app/styles/tokens.css` as CSS variables. Components use the semantic names only.
- Type is Figtree for the interface, Geist Mono for IDs and hashes, and Nunito for the wordmark.
- Every screen has loading, empty and error states, and every control works from the keyboard.

## Requirements

- Node.js 20 or newer
- pnpm 11
- One AI option (see step 3 below): a local model server such as Ollama, or an OpenAI-compatible hosted endpoint
- A Cloudflare account, only if you want to deploy or use Cloudflare AI Gateway

## Run locally

### 1. Install

```bash
git clone <repo-url>
cd <repo-folder>
pnpm install
```

### 2. Create your env files

```bash
cp apps/api/.dev.vars.example apps/api/.dev.vars
cp apps/web/.env.example apps/web/.env
```

Edit `apps/api/.dev.vars`. A working local setup looks like this:

```bash
AUTH_MODE=dev
ADMIN_EMAILS=dev@local
INVESTIGATE_INLINE=true

ADMIN_EMAIL=admin@trails.local
ADMIN_PASSWORD=choose-a-password
SESSION_SECRET=any-random-text-of-at-least-32-characters
SECRETS_MASTER_KEY=any-other-random-text-of-at-least-32-characters

AI_ACTIVE_PROFILE=onprem
AI_PROFILES='[{"name":"hosted","label":"Hosted","kind":"hosted","base_url":"https://gateway.ai.cloudflare.com/v1/<ACCOUNT_ID>/<GATEWAY_ID>/compat","model":"<provider>/<model>"},{"name":"onprem","label":"On-premise","kind":"onprem","base_url":"http://localhost:11434/v1","model":"<ollama-model>","extra_body":{"reasoning_effort":"none"},"timeout_ms":180000}]'

AI_KEY_HOSTED=
AI_KEY_ONPREM=
```

`apps/web/.env`:

```bash
VITE_ICONS_MODE=api
```

Every variable is described in the table further down.

### 3. Choose an AI model

**Option A: local model with Ollama (no account needed)**

1. Install [Ollama](https://ollama.com) and start it.
2. Pull a model that supports tool calling. Check the model's page in the Ollama library for a tools badge.

   ```bash
   ollama pull <ollama-model>
   ```

3. Put the same model name in the `onprem` profile in `AI_PROFILES`, and keep `AI_ACTIVE_PROFILE=onprem`.
4. If the model is a reasoning model, turn its thinking off. It is far slower with it on and the agent does not need it. For Ollama, add `"extra_body":{"reasoning_effort":"none"}` to the profile. A profile's `extra_body` is merged into every request to that model, and it cannot replace `model`, `messages`, `tools`, `tool_choice`, `max_tokens` or `temperature`.
5. A local model that handles several cases at once can answer slowly. Raise the profile's `timeout_ms` (for example `180000`) if investigations fail with a timeout.

**Option B: hosted model through Cloudflare AI Gateway**

1. In the Cloudflare dashboard, create an AI Gateway and note your account ID and gateway ID.
2. Replace `<ACCOUNT_ID>` and `<GATEWAY_ID>` in the `hosted` profile, and set `model` to `<provider>/<model>`.
3. Put the provider API key in `AI_KEY_HOSTED`.
4. Set `AI_ACTIVE_PROFILE=hosted`.

Any other OpenAI-compatible endpoint also works. Add it as a profile with its own `base_url` and `model`.

### 4. Set up the local database

```bash
pnpm db:reset:local
```

This clears the local database and applies the migrations. It adds no data. The first admin is created on the first sign-in from `ADMIN_EMAIL` and `ADMIN_PASSWORD` in `apps/api/.dev.vars`.

### 5. Start the app

```bash
pnpm dev
```

- Dashboard: http://localhost:5174
- API: http://localhost:8787/api/v1 (health check at `/api/v1/health`)

Open the dashboard, choose **Have a password? Sign in with your email**, and use `ADMIN_EMAIL` and `ADMIN_PASSWORD`. That opens the platform console at `/platform`.

To onboard a client, create a workspace there and name its first admin. The console shows that admin's one-time password once. They sign in with their email and that password, then invite their own team from **Team**, which shows each person's one-time password the same way. The first time anyone signs in with a one-time password they are asked to choose their own. Anyone can change theirs from the account menu. An admin can reset a teammate's from **Team**, and the platform admin can reset a workspace admin's from the tenant list.

### Walkthrough: from a new tenant to a proof

The whole path is also written as a test, `apps/api/src/e2e.test.ts`, which you can run with `pnpm --filter api exec vitest run src/e2e.test.ts`. By hand, it goes like this:

1. A platform operator creates a workspace and names its first admin (`POST /platform/tenants`). The response holds a one-time password. The admin signs in with their email and that password, then chooses their own.
2. The admin turns shadow mode off (`PATCH /settings/safety`) and imports a pack (`POST /packs/payment-not-credited/import`). That creates the tools and the case type.
3. The admin adds two webhook endpoints under Settings: one called `core_banking` that receives approved actions, and one that receives `ledger.sealed` events for anchoring.
4. The admin creates an intake endpoint that maps the provider payload to the case fields. The provider posts a signed payload to it and a case is created.
5. The agent investigates, cites its evidence and proposes an outcome. The rules decide whether it can go ahead, and the action waits in the approval queue (`GET /approvals`).
6. An analyst approves the action. It is delivered to `core_banking` with the action id as the idempotency key, and the case closes once the delivery is confirmed.
7. The sealer signs a block and sends its hash to the anchor endpoint.
8. Download the proof for the case (`GET /cases/{id}/proof`) and check it offline with `node scripts/verify-ledger.mjs bundle.json`.
9. Change one stored value and `GET /ledger/verify` fails at that entry.

To start over, stop the app and run `pnpm db:reset:local`. It clears the local database and applies the migrations.

## Environment variables

### API (`apps/api/.dev.vars` locally, Worker vars and secrets when deployed)

| Name                                                      | Required                 | Description                                                                                                                                                                                                                                                                                                                                                         |
| --------------------------------------------------------- | ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `AUTH_MODE`                                               | Yes                      | `dev` skips Cloudflare Access: the dashboard signs in by staff ID, and API calls without one run as `dev@local` (an admin). `wrangler.jsonc` defaults to `access`, so local use needs `dev` in `.dev.vars`. `access` verifies Cloudflare Access tokens.                                                                                                             |
| `ADMIN_EMAILS`                                            | With `access`            | Comma-separated emails. The first person in this list to sign in becomes the first admin, but only while the team is empty. After that the team is managed in the app. Ignored in `dev` mode.                                                                                                                                                                       |
| `PLATFORM_OPERATORS`                                      | No                       | Comma-separated emails allowed to use the `/platform` routes. In `dev` mode send `x-dev-user` and `x-platform-mfa: 000000` with each platform request.                                                                                                                                                                                                              |
| `ADMIN_EMAIL`                                             | No                       | The platform admin for password sign-in. Created the first time anyone signs in, with `ADMIN_PASSWORD` stored as a salted hash. Changing `ADMIN_PASSWORD` later does not change an existing password.                                                                                                                                                               |
| `ADMIN_PASSWORD`                                          | No                       | The first password for `ADMIN_EMAIL`. Set it as a Worker secret in production.                                                                                                                                                                                                                                                                                      |
| `SESSION_SECRET`                                          | With password sign-in    | Signs the session cookie. At least 32 random characters. Set it as a Worker secret in production.                                                                                                                                                                                                                                                                   |
| `PLATFORM_MFA_ENFORCED_BY_ACCESS`                         | With `access`            | Set to `true` once your Access policy requires MFA. Platform routes refuse sign-in until it is.                                                                                                                                                                                                                                                                     |
| `ACCESS_TEAM_DOMAIN`                                      | When `access`            | Your Cloudflare Access team domain, for example `your-team.cloudflareaccess.com`.                                                                                                                                                                                                                                                                                   |
| `ACCESS_AUD`                                              | When `access`            | The application audience tag from your Access application.                                                                                                                                                                                                                                                                                                          |
| `INVESTIGATE_INLINE`                                      | No                       | `true` runs investigations inside the Worker. `false` sends them through Cloudflare Queues. Use `true` for local work.                                                                                                                                                                                                                                              |
| `AI_PROFILES`                                             | Yes                      | JSON array on one line. Each profile has `name`, `label`, `kind` (`hosted` or `onprem`), `base_url` and `model`, and optionally `extra_body` (extra fields sent with every request) and `timeout_ms` (how long to wait for one model reply, default 60000).                                                                                                         |
| `AI_ACTIVE_PROFILE`                                       | Yes                      | Name of the profile used by default. It can be changed later in Settings.                                                                                                                                                                                                                                                                                           |
| `AI_KEY_<NAME>`                                           | Per profile              | API key for the profile with that name, in upper case. For example `AI_KEY_HOSTED`. Leave blank if the server needs no key.                                                                                                                                                                                                                                         |
| `AI_GATEWAY_AUTH_TOKEN`                                   | No                       | Only needed if your AI Gateway has authentication enabled.                                                                                                                                                                                                                                                                                                          |
| `SECRETS_MASTER_KEY`                                      | For connections          | At least 32 random characters. Credentials saved on a connection are encrypted with a key derived from this value and the workspace. Set it as a Worker secret. If you change it, saved credentials can no longer be read and must be entered again.                                                                                                                |
| `LEDGER_SIGNING_KEY`                                      | For sealed ledger blocks | Ed25519 private key, PKCS8 in base64. Create one with `node scripts/ledger-keygen.mjs` and set it as a Worker secret. Without it the ledger stays hash-linked but unsigned. Keep the printed key id: it is the key an auditor should expect first. To rotate, set the new key here and the old one as `LEDGER_SIGNING_KEY_PREVIOUS` until the next block is sealed. |
| `LEDGER_SEAL_MAX_ENTRIES` / `LEDGER_SEAL_MAX_AGE_SECONDS` | No                       | Seal a block when this many entries wait (default 500) or the oldest has waited this long (default 300).                                                                                                                                                                                                                                                            |
| `TRAILS_MODE`                                             | No                       | `sealed` for a self-hosted deployment: tools, actions, webhooks and the model may only reach hosts inside the tenant network (private addresses and single-label service names, over http or https on any port) or hosts named in `SEALED_ALLOWED_HOSTS`. Anything else is refused when saved and again when called. Unset means hosted.                            |
| `SEALED_ALLOWED_HOSTS`                                    | No                       | Comma-separated host names a sealed deployment may still reach outside the tenant network, over https on port 443 only.                                                                                                                                                                                                                                             |

### Web (`apps/web/.env`)

| Name              | Required | Description                                                                                                                                  |
| ----------------- | -------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| `VITE_ICONS_MODE` | No       | `api` loads icons from the public Iconify API (local development). `offline` bundles them into the build (production and on-premise builds). |

## Commands

| Command                           | What it does                                                                                                                                                                                                                     |
| --------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm dev`                        | Runs the API and the dashboard together                                                                                                                                                                                          |
| `pnpm typecheck`                  | Type-checks every package                                                                                                                                                                                                        |
| `pnpm lint`                       | Runs ESLint                                                                                                                                                                                                                      |
| `pnpm test`                       | Runs the unit and route tests                                                                                                                                                                                                    |
| `pnpm db:migrate:local`           | Applies database migrations to the local database                                                                                                                                                                                |
| `pnpm --filter api db:generate`   | Generates a new migration after you change `schema.ts`                                                                                                                                                                           |
| `pnpm db:reset:local`             | Clears the local database and migrates it                                                                                                                                                                                        |
| `pnpm openapi:export`             | Writes `apps/api/openapi.json`                                                                                                                                                                                                   |
| `pnpm --filter web api:generate`  | Regenerates the typed API client from `openapi.json`                                                                                                                                                                             |
| `pnpm --filter web icons:check`   | Confirms every icon name used in the app exists                                                                                                                                                                                  |
| `pnpm --filter web icons:build`   | Builds the offline icon bundle                                                                                                                                                                                                   |
| `pnpm docs:dev`                   | Previews the product documentation site (see Product documentation)                                                                                                                                                              |
| `pnpm docs:sync`                  | Copies `openapi.json` into the documentation site                                                                                                                                                                                |
| `pnpm tamper-demo`                | Changes a stored value and shows the ledger check and the anchor catch it                                                                                                                                                        |
| `pnpm --filter api injection:run` | Runs the prompt-injection setups against a real model and writes `docs/research/INJECTION-RUN.md`. `INJECTION_PROFILE` picks the profile from `AI_PROFILES` (default `onprem`), `INJECTION_RUNS` sets runs per setup (default 3) |
| `pnpm run deploy`                 | Builds the dashboard and deploys everything (see Deploying)                                                                                                                                                                      |

After changing an API route or schema, run `pnpm openapi:export` and then `pnpm --filter web api:generate`.

## Deploying to Cloudflare

The app deploys itself from GitHub. Every push to `main` runs the checks (formatting, types, lint, tests) and, if they pass, deploys. Pull requests only run the checks. You do not need to log in to Cloudflare from your machine.

On each deploy, the workflow:

1. Builds the dashboard with offline icons, so the app never calls the public Iconify service.
2. Looks up your D1 database, KV namespace, R2 bucket and queues by name and creates any that are missing. Running it again changes nothing. If R2 is not enabled on your account, it carries on without it.
3. Applies the database migrations.
4. Deploys the Worker and the dashboard together, so one address serves both.
5. Uploads the AI keys as Worker secrets.

### One-time setup

**1. Create a Cloudflare API token.** In the Cloudflare dashboard go to My Profile, API Tokens, Create Token, Custom token. Give it edit access, scoped to your account, to Workers Scripts, D1, Workers KV Storage, Workers R2 Storage and Queues. If you want one token for everything, also add Workers AI. If a deploy later fails with a permissions message, add the permission it names.

**2. Add repository secrets** (GitHub: Settings, Secrets and variables, Actions, Secrets):

| Secret                  | What it is                                                                                                  |
| ----------------------- | ----------------------------------------------------------------------------------------------------------- |
| `CLOUDFLARE_API_TOKEN`  | The token from step 1.                                                                                      |
| `CLOUDFLARE_ACCOUNT_ID` | Your account ID. It is on the right of the Workers overview page.                                           |
| `AI_KEY_HOSTED`         | A token that can run Workers AI models. It can be the same token as above if you gave it Workers AI access. |
| `AI_GATEWAY_AUTH_TOKEN` | Optional. Only if you send AI traffic through an authenticated AI Gateway.                                  |
| `SECRETS_MASTER_KEY`    | At least 32 random characters. Encrypts saved credentials and second-factor keys. Do not change it later.   |
| `LEDGER_SIGNING_KEY`    | Signs ledger blocks. Create one with `node scripts/ledger-keygen.mjs`.                                      |
| `SESSION_SECRET`        | At least 32 random characters. Signs the sign-in cookie.                                                    |
| `ADMIN_EMAIL`           | The platform admin's email. Created on the first sign-in.                                                   |
| `ADMIN_PASSWORD`        | The platform admin's first password. The admin is asked for an authenticator code after it.                 |

**3. Add repository variables** (same page, Variables tab):

| Variable                            | What it is                                                                                                    |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| `ADMIN_EMAILS`                      | The work email of the first admin. They become the first admin the first time they sign in.                   |
| `ACCESS_TEAM_DOMAIN`                | Your Access team domain, for example `your-team.cloudflareaccess.com`. Set after step 5 below.                |
| `ACCESS_AUD`                        | The Access application's audience tag. Set after step 5 below.                                                |
| `AI_MODEL`                          | Optional. Defaults to `@cf/meta/llama-3.3-70b-instruct-fp8-fast`.                                             |
| `AI_TIMEOUT_MS`                     | Optional. How long to wait for one model reply. Defaults to 60000.                                            |
| `WORKER_NAME`                       | Optional. Defaults to `trails`. Changing it later creates a new Worker.                                       |
| `D1_DATABASE_ID`, `KV_NAMESPACE_ID` | Optional. Only if you want to use resources you created yourself instead of letting the workflow create them. |

**R2 is optional.** R2 only stores copies of case files; without it the case file is built whenever someone asks for it. R2 has to be switched on once per Cloudflare account (R2 in the dashboard, which may ask for a payment method even though there is a free allowance). If it is off, the deploy still succeeds, prints a warning, and leaves R2 out. Enable it later and re-run the workflow to turn storage on.

**4. Push to `main`.** The workflow runs. Until the two repository secrets from step 2 exist, the deploy job skips itself and says why. When it finishes, the Worker is live at `https://<worker name>.<your workers.dev subdomain>.workers.dev`.

**5. Put Cloudflare Access in front of it.** Until you do, every request is refused, which is the safe default.

1. In Cloudflare Zero Trust, add a self-hosted application for the Worker's address (no path, so it covers the whole site) and create a policy for your team.
2. Copy the application's audience tag into the `ACCESS_AUD` variable and your team domain into `ACCESS_TEAM_DOMAIN`. The tag must be the one for the application that protects the Worker's address, or every request is rejected as the wrong audience.
3. In GitHub, open Actions, pick the latest run of "CI and deploy" and choose Re-run all jobs, or push any change.
4. Open the app. The first admin from `ADMIN_EMAILS` (the exact email they use to sign in to Access) signs in through Access and is created as an admin automatically, and only because the team is still empty.
5. Open Team and invite everyone else with a name, work email, staff ID and role. They sign in through Access with that email, which activates them.

### How sign-in works

People sign in through Cloudflare Access. The Worker checks the signed token Access adds to every request (signature against your team's public keys, audience, issuer and expiry) and then looks the person up in the team list. Access proves who someone is. The team list decides whether they get in and what they can do.

Roles: an admin configures the workspace and manages the team, an analyst works cases and is the only role that decides them, and support sees case status and outcomes to answer customers. Admins cannot change or suspend themselves, and the last active admin cannot be removed. Suspending someone blocks their next request. Every change is written to the access log in Audit.

If someone gets through Access but is not on the team, they see a message asking them to contact an admin. Service tokens are not supported for the dashboard API because they carry no email.

## Running a model on-premise

The Worker reaches an on-premise model over an OpenAI-compatible URL. To expose a model server running inside your network:

1. Start the server (Ollama on port 11434, or vLLM with its OpenAI-compatible server).
2. Create a tunnel to it. For a quick test:

   ```bash
   cloudflared tunnel --url http://localhost:11434
   ```

   Quick tunnels are for testing only. For anything real, create a named tunnel and restrict who can reach it.

3. Set the `onprem` profile's `base_url` to `https://<tunnel-host>/v1` and its `model` to the model name your server reports.
4. Open Settings, select the On-premise profile and press Test connection.

Only masked case data is sent to the model. Names and account numbers are masked before they reach a prompt.

## Troubleshooting

- **Cases stay in Investigating.** Press Test connection in Settings. For Ollama, confirm the model is pulled and supports tool calling. Check the `pnpm dev` output for provider errors.
- **401 errors locally.** `AUTH_MODE` must be `dev` in `apps/api/.dev.vars`. Restart `pnpm dev` after editing it.
- **Icons do not load.** Use `VITE_ICONS_MODE=api` locally. In `offline` mode, run `pnpm --filter web icons:build` first.
- **Port already in use.** The dashboard uses 5174 and the API uses 8787. If 5174 is taken, the dashboard moves to the next free port and prints it. Stop whatever is using 8787.
- **Single sign-on fails after you pass Access.** The page says single sign-on is not set up, or that your email is not set up. Check that `ACCESS_AUD` matches the audience tag of the Access application that covers the Worker's address, that `ADMIN_EMAILS` holds the email you sign in with, and that you re-ran the deploy after changing either.
- **Stale data.** Stop the app and run `pnpm db:reset:local`.
