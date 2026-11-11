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

trails started as a dispute investigator for one bank and is being rebuilt as a platform that any business can connect to.

What the code does today:

- Investigates the 40 seeded demo disputes with eight built-in tools and a fixed policy.
- Records each step in a per-investigation hash chain.
- Runs on Cloudflare Workers with a React dashboard, and works with hosted or on-premise models.
- Has staff roles admin, analyst and viewer, with an access log.

What is being built now: tools and case types as data, a rule evaluator, workspaces, the resolution action lifecycle with shadow mode, the signed and anchored ledger with an offline verifier, the four roles and the platform console. The plan, the owners and the full description of the product are in the documentation below.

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

| Document                                           | What it covers                                        |
| -------------------------------------------------- | ----------------------------------------------------- |
| [`docs/TRAILS.md`](docs/TRAILS.md)                 | What trails is and does, in full. The source of truth |
| [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md)     | Components, schemas, diagrams, milestones             |
| [`docs/USE-CASES.md`](docs/USE-CASES.md)           | The six businesses the design is tested against       |
| [`docs/BUSINESS-MODEL.md`](docs/BUSINESS-MODEL.md) | Customers, pricing, economics, risks                  |
| [`docs/TASKS.md`](docs/TASKS.md)                   | Task map. Each person's tasks are in `docs/tasks/`    |
| [`docs/DECISIONS.md`](docs/DECISIONS.md)           | Deliberate choices and deviations, with reasons       |

## Contributing

Branches, commit messages, pull requests and formatting are in [`CONTRIBUTING.md`](CONTRIBUTING.md). Read it before your first commit.

## Design system

The interface is built from one design system, documented as a gallery inside the app. Run `pnpm dev` and open http://localhost:5173/design for tokens, components and patterns in light and dark, `/brand` for the mark and lockup, and `/charts` for the chart styles. These routes only exist in development.

- Colours, type, radius and motion live in `apps/web/app/styles/tokens.css` as CSS variables. Components use the semantic names only.
- Type is Figtree for the interface, Geist Mono for IDs and hashes, and Nunito for the wordmark.
- Every screen has loading, empty and error states, and every control works from the keyboard.

trails is a prototype. The Access name and wordmark shown in the interface belong to Access Bank, and nothing here is an official Access Bank product.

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

AI_ACTIVE_PROFILE=onprem
AI_PROFILES='[{"name":"hosted","label":"Hosted","kind":"hosted","base_url":"https://gateway.ai.cloudflare.com/v1/<ACCOUNT_ID>/<GATEWAY_ID>/compat","model":"<provider>/<model>"},{"name":"onprem","label":"On-premise","kind":"onprem","base_url":"http://localhost:11434/v1","model":"<ollama-model>","extra_body":{"reasoning_effort":"none"},"timeout_ms":180000}]'

AI_KEY_HOSTED=
AI_KEY_ONPREM=
```

`apps/web/.env`:

```bash
VITE_ICONS_MODE=api
VITE_MOCK=0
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
pnpm db:migrate:local
pnpm db:seed
```

The seed script creates synthetic customers, merchants, transactions and 40 demo disputes. No real data is involved.

### 5. Start the app

```bash
pnpm dev
```

- Dashboard: http://localhost:5173
- API: http://localhost:8787/api/v1 (health check at `/api/v1/health`)

### 6. Try it

1. Open Settings and press Test connection on the active AI profile.
2. Sign in with a staff ID from the seeded team (the sign-in screen lists them; `100001` is an admin). Then go to Cases and use Submit demo cases.
3. Watch the cases move from Queued to Investigating to Resolved or Needs review.
4. Open a case to see the reasoning trace, the cited evidence and the draft customer message.

### Walkthrough: from a new tenant to a proof

The whole path is also written as a test, `apps/api/src/e2e.test.ts`, which you can run with `pnpm --filter api exec vitest run src/e2e.test.ts`. By hand, it goes like this:

1. A platform operator creates a workspace and names its first admin (`POST /platform/tenants`). The admin signs in with their own identity.
2. The admin turns shadow mode off (`PATCH /settings/safety`) and imports a pack (`POST /packs/payment-not-credited/import`). That creates the tools and the case type.
3. The admin adds two webhook endpoints under Settings: one called `core_banking` that receives approved actions, and one that receives `ledger.sealed` events for anchoring.
4. The admin creates an intake endpoint that maps the provider payload to the case fields. The provider posts a signed payload to it and a case is created.
5. The agent investigates, cites its evidence and proposes an outcome. The rules decide whether it can go ahead, and the action waits in the approval queue (`GET /approvals`).
6. An analyst approves the action. It is delivered to `core_banking` with the action id as the idempotency key, and the case closes once the delivery is confirmed.
7. The sealer signs a block and sends its hash to the anchor endpoint.
8. Download the proof for the case (`GET /cases/{id}/proof`) and check it offline with `node scripts/verify-ledger.mjs bundle.json`.
9. Change one stored value and `GET /ledger/verify` fails at that entry.

### Look around without the API

To explore every screen on built-in sample data, with no API or database running, set `VITE_MOCK=1` in `apps/web/.env` and start only the dashboard:

```bash
pnpm --filter web dev
```

The sign-in screen then offers five people: two admins, an analyst, a support agent and a platform operator. Each sees only the pages their role allows. Changes you make last until you reload. On the Ledger page, a button breaks the sample ledger so you can see how a failed verification looks.

To start over, stop the app and run `pnpm db:reset:local`. It clears the local database, applies the migrations and seeds it again.

## Environment variables

### API (`apps/api/.dev.vars` locally, Worker vars and secrets when deployed)

| Name                                                      | Required                 | Description                                                                                                                                                                                                                                                                                                                                                         |
| --------------------------------------------------------- | ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `AUTH_MODE`                                               | Yes                      | `dev` skips Cloudflare Access: the dashboard signs in by staff ID, and API calls without one run as `dev@local` (an admin). `wrangler.jsonc` defaults to `access`, so local use needs `dev` in `.dev.vars`. `access` verifies Cloudflare Access tokens.                                                                                                             |
| `ADMIN_EMAILS`                                            | With `access`            | Comma-separated emails. The first person in this list to sign in becomes the first admin, but only while the team is empty. After that the team is managed in the app. Ignored in `dev` mode.                                                                                                                                                                       |
| `PLATFORM_OPERATORS`                                      | No                       | Comma-separated emails allowed to use the `/platform` routes. In `dev` mode send `x-dev-user` and `x-platform-mfa: 000000` with each platform request.                                                                                                                                                                                                              |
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

### Web (`apps/web/.env`)

| Name              | Required | Description                                                                                                                                  |
| ----------------- | -------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| `VITE_ICONS_MODE` | No       | `api` loads icons from the public Iconify API (local development). `offline` bundles them into the build (production and on-premise builds). |
| `VITE_MOCK`       | No       | `1` runs the dashboard on built-in sample data with no API. Leave at `0` for real use.                                                       |

## Commands

| Command                          | What it does                                                              |
| -------------------------------- | ------------------------------------------------------------------------- |
| `pnpm dev`                       | Runs the API and the dashboard together                                   |
| `pnpm typecheck`                 | Type-checks every package                                                 |
| `pnpm lint`                      | Runs ESLint                                                               |
| `pnpm test`                      | Runs the unit and route tests                                             |
| `pnpm db:migrate:local`          | Applies database migrations to the local database                         |
| `pnpm --filter api db:generate`  | Generates a new migration after you change `schema.ts`                    |
| `pnpm db:seed`                   | Seeds synthetic data and demo disputes                                    |
| `pnpm db:reset:local`            | Clears the local database, migrates it and seeds it again                 |
| `pnpm --filter api db:seed:sql`  | Writes the seed as SQL for a remote database, without the demo team       |
| `pnpm openapi:export`            | Writes `apps/api/openapi.json`                                            |
| `pnpm --filter web api:generate` | Regenerates the typed API client from `openapi.json`                      |
| `pnpm --filter web icons:check`  | Confirms every icon name used in the app exists                           |
| `pnpm --filter web icons:build`  | Builds the offline icon bundle                                            |
| `pnpm eval`                      | Runs the seeded demo disputes through the agent and prints accuracy       |
| `pnpm tamper-demo`               | Changes a stored value and shows the ledger check and the anchor catch it |
| `pnpm run deploy`                | Builds the dashboard and deploys everything (see Deploying)               |

After changing an API route or schema, run `pnpm openapi:export` and then `pnpm --filter web api:generate`.

## Evaluating a model

With the app running:

```bash
pnpm eval
pnpm eval --profile onprem
```

The eval submits all 40 demo cases, waits for them to finish, and prints a report: classification accuracy, how often the policy engine reached the expected outcome, how long investigations took, how often the cited evidence checked out, a table per scenario, and every case that missed.

- `--profile <name>` switches the active AI profile for the run and puts the previous one back afterwards.
- It talks to `http://localhost:8787` by default. Set `API_URL` to point somewhere else, and pass `--header "Name: value"` (repeatable) if the API needs extra headers.
- It uses up the demo cases. A second run reports on the same cases instead of creating new ones; run `pnpm db:reset:local` to start from a clean set.
- Exit code 0 means the targets were met (classification and disposition at least 90%, evidence validity 100%), 1 means they were not, and 2 means the run itself failed.
- A full run sends 40 investigations to the model. With inline processing (`INVESTIGATE_INLINE=true`) at most three run at a time, which keeps hosted models from rate limiting you. Expect it to take a while on a large hosted model.

## Deploying to Cloudflare

The app deploys itself from GitHub. Every push to `main` runs the checks (formatting, types, lint, tests) and, if they pass, deploys. Pull requests only run the checks. You do not need to log in to Cloudflare from your machine.

On each deploy, the workflow:

1. Builds the dashboard with offline icons, so the app never calls the public Iconify service.
2. Looks up your D1 database, KV namespace, R2 bucket and queues by name and creates any that are missing. Running it again changes nothing. If R2 is not enabled on your account, it carries on without it.
3. Applies the database migrations.
4. Deploys the Worker and the dashboard together, so one address serves both.
5. Uploads the AI keys as Worker secrets.

It never loads demo data. That is a separate, manual step (see below).

### One-time setup

**1. Create a Cloudflare API token.** In the Cloudflare dashboard go to My Profile, API Tokens, Create Token, Custom token. Give it edit access, scoped to your account, to Workers Scripts, D1, Workers KV Storage, Workers R2 Storage and Queues. If you want one token for everything, also add Workers AI. If a deploy later fails with a permissions message, add the permission it names.

**2. Add repository secrets** (GitHub: Settings, Secrets and variables, Actions, Secrets):

| Secret                  | What it is                                                                                                  |
| ----------------------- | ----------------------------------------------------------------------------------------------------------- |
| `CLOUDFLARE_API_TOKEN`  | The token from step 1.                                                                                      |
| `CLOUDFLARE_ACCOUNT_ID` | Your account ID. It is on the right of the Workers overview page.                                           |
| `AI_KEY_HOSTED`         | A token that can run Workers AI models. It can be the same token as above if you gave it Workers AI access. |
| `AI_GATEWAY_AUTH_TOKEN` | Optional. Only if you send AI traffic through an authenticated AI Gateway.                                  |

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

1. In Cloudflare Zero Trust, add a self-hosted application for the Worker's address and create a policy for your team.
2. Copy the application's audience tag into the `ACCESS_AUD` variable and your team domain into `ACCESS_TEAM_DOMAIN`.
3. In GitHub, open Actions, pick the latest run of "CI and deploy" and choose Re-run all jobs, or push any change.
4. Open the app. The first admin from `ADMIN_EMAILS` signs in through Access and is created as an admin automatically, and only because the team is still empty.
5. Open Team and invite everyone else with a name, work email, staff ID and role. They sign in through Access with that email, which activates them.

### How sign-in works

People sign in through Cloudflare Access. The Worker checks the signed token Access adds to every request (signature against your team's public keys, audience, issuer and expiry) and then looks the person up in the team list. Access proves who someone is. The team list decides whether they get in and what they can do.

Roles: an admin can do everything, an analyst can act on cases, and a viewer can read cases and the audit log. Admins cannot change or suspend themselves, and the last active admin cannot be removed. Suspending someone blocks their next request. Every change is written to the access log in Audit.

If someone gets through Access but is not on the team, they see a message asking them to contact an admin. Service tokens are not supported for the dashboard API because they carry no email.

### Loading demo data (optional, manual)

Deploys never touch your data. To load the synthetic demo cases into the deployed database, run this once from your machine, with the token and account ID in your environment:

```bash
export CLOUDFLARE_API_TOKEN=...   # the token from step 1
export CLOUDFLARE_ACCOUNT_ID=...
pnpm --filter api deploy:prepare
pnpm --filter api db:seed:sql
pnpm --filter api exec wrangler d1 execute DB --remote --config wrangler.deploy.json --file .wrangler/seed.sql
```

The `deploy:prepare` step is needed even if the workflow already deployed the app. The workflow generates `wrangler.deploy.json` on its own runner, so it does not exist on your machine, and the database ID in `wrangler.jsonc` is only a placeholder. Running `deploy:prepare` writes the real ID into a local `wrangler.deploy.json`.

This adds fake customers, merchants, transactions and demo cases on top of whatever is there, so use it on a fresh database only. It does not add any staff, so it never gets in the way of setting up your real first admin. (Add `--with-team` to `db:seed:sql` if you want the demo team too, but only on a throwaway database.) There is no in-app reset. To start over, delete the D1 database in the Cloudflare dashboard and push again.

### Deploying by hand

`pnpm run deploy` does the same as the workflow from your machine. It needs the same values in your environment as the table above (`CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID` and so on). Note the `run`: plain `pnpm deploy` is a different, built-in pnpm command.

### Rolling back

Each deploy is a version in Cloudflare. In the dashboard open the Worker, Deployments, and roll back to an earlier version. Database migrations are not rolled back.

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

If you deploy the whole system inside your own infrastructure, the same profile points straight at the local server and no tunnel is needed.

## Troubleshooting

- **Cases stay in Investigating.** Press Test connection in Settings. For Ollama, confirm the model is pulled and supports tool calling. Check the `pnpm dev` output for provider errors.
- **401 errors locally.** `AUTH_MODE` must be `dev` in `apps/api/.dev.vars`. Restart `pnpm dev` after editing it.
- **Icons do not load.** Use `VITE_ICONS_MODE=api` locally. In `offline` mode, run `pnpm --filter web icons:build` first.
- **Port already in use.** The dashboard uses 5173 and the API uses 8787. Stop whatever is using them.
- **Stale data.** Stop the app and run `pnpm db:reset:local`.
