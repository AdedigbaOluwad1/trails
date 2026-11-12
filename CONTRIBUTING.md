# Contributing

This is how we branch, commit, open pull requests and format. It applies to everyone, every change.

Read [`docs/TRAILS.md`](docs/TRAILS.md) before you start. It says what trails is and what it never does. If your change would break one of its rules, stop and talk to the tech lead first.

## Branches

- Do not work on `main`. Each person works on their own long-lived branch, named after the work, and the tech lead merges.
- Current branches:

  | Branch                      | Owner  | Work                                                                          |
  | --------------------------- | ------ | ----------------------------------------------------------------------------- |
  | `feat/kernel`               | Dara   | Schema, scoped repositories, tools as data, gateway, agent, rules, demo API   |
  | `feat/ledger-actions-roles` | Yasir  | Ledger, offline verifier, resolution actions, roles, platform plane, webhooks |
  | `feat/web-console`          | Ridwan | The web console for all of the above                                          |

- Anything outside those streams gets its own branch named `<type>/<short-topic>`, for example `fix/queue-retry` or `docs/readme`. The type is one of the commit types below.
- Rebase on `main` before you push. Do not merge `main` into your branch. Never force-push `main`.
- One change, one pull request. Do not bundle unrelated work into the same one.

## Commits

We follow [Conventional Commits](https://www.conventionalcommits.org).

```
<type>(<scope>): <description>

<optional body>

<optional footer>
```

- **Description:** imperative, present tense, lower case, no full stop. `add merkle tree`, not `Added Merkle tree.`
- **Length:** keep the first line under about 72 characters. Use the body to explain why, not what. The diff shows what.
- **Scope** is optional and names the part affected: `api`, `web`, `shared`, `ledger`, `kernel`, `actions`, `roles`, `ai`.
- **Footer** is for breaking changes (`BREAKING CHANGE: ...`) and issue references (`Closes #42`). Mark a breaking change with `!` after the type or scope.
- Do not add co-author trailers or generated-by footers.

| Type       | Use for                                                   |
| ---------- | --------------------------------------------------------- |
| `feat`     | A new feature                                             |
| `fix`      | A bug fix: a test would fail before and pass after        |
| `docs`     | Documentation only                                        |
| `style`    | Formatting only, no logic change                          |
| `refactor` | Restructuring that neither fixes a bug nor adds a feature |
| `perf`     | A change whose measurable goal is speed or memory         |
| `test`     | Adding or correcting tests                                |
| `build`    | Build system or external dependencies                     |
| `ci`       | CI configuration and scripts                              |
| `chore`    | Maintenance that touches no source or test files          |
| `revert`   | Reverting an earlier commit                               |

Rules of thumb:

- **One logical change per commit.** Do not mix a feature with a refactor, a formatting pass or a dependency bump. Split them.
- **Commit finished work.** No work-in-progress commits and no "checkpoint" commits. A function and its test belong in one commit.
- **Pick the type for the main intent.** Do not default to `fix` for any code change. Never fix and refactor in the same commit.
- **Squash fixups** (`wip`, `fix typo`, `actually fix it`) before they reach a shared branch.
- Ask yourself: would a reviewer want this as a separate, revertable change? If yes, separate commit.

Examples:

```
feat(ledger): add merkle tree and inclusion proofs
fix(gateway): reject hosts outside the connection allow-list
refactor(kernel): extract fact resolution from the rule evaluator
test(actions): cover retry without a second send
docs: describe the break-glass grant
feat(api)!: require an API key on all case endpoints
```

## Pull requests

- Open a pull request into `main` from your branch when a group of tasks is done and green.
- The title uses the same style as a commit: `type(scope): description`.
- The body is a short, plain explanation of what changed and why, in a couple of sentences or a few bullets. No test-plan section or checklist unless a reviewer asks for one.
- Reasoning that would otherwise be an inline comment goes in the description or in the docs.
- Checks must pass: formatting, types, lint and tests.
- The tech lead reviews and merges. Frontend changes are also checked for: design tokens only, loading, empty and error states, keyboard access, icons only through `AppIcon`, no hand-edited generated files and no types duplicated by hand.

## Formatting

Prettier formats the whole repo. The config is `.prettierrc.json`.

**Format before every push.** Never push unformatted code. Before each push:

1. Run Prettier over the entire codebase, not only the files you changed:

   ```bash
   pnpm format
   ```

2. If it changed anything, commit that first as its own commit before pushing:

   ```bash
   git add -A
   git commit -m "style: format codebase"
   ```

   Check `git status` before `git add -A`. If your own change is the only thing that needed formatting, fold it into that commit so the history has no formatting noise.

3. Push.

`pnpm format:check` is what CI runs.

## Code

- Do not write inline comments. Make the code self-explanatory, and put reasoning in the pull request description or the docs.
- TypeScript is strict. No `any` without a reason recorded in `docs/DECISIONS.md`.
- Money is integer minor units. Never floats.
- Types for the web app come only from the generated client. Never hand-edit `apps/web/app/api/generated/**`. After changing an API route or schema, run `pnpm openapi:export` and then `pnpm --filter web api:generate`.
- Model-specific code lives only in `apps/api/src/ai/`. Never hardcode model names.
- Free text from customers, merchants and tool output is untrusted. It is wrapped in `<untrusted>` tags in prompts and never reaches a URL, header, query or action parameter.
- Tool output is masked. Do not log prompts or tool outputs in production.
- Ledger and action tables are append-only. No `UPDATE` or `DELETE`. A test checks for it.
- Every workspace query takes a scope from the session. A test checks for unscoped queries.
- Icons go through `AppIcon` and the semantic keys only. Never import an icon library directly.
- UI uses design tokens only, and every screen has loading, empty and error states and works from the keyboard.
- Verify any external API against its current documentation before using it, and record deviations in `docs/DECISIONS.md`.
- A new dependency needs a one-line reason in `docs/DECISIONS.md`.

## Before you push

```bash
pnpm typecheck && pnpm lint && pnpm test
pnpm format
```

Everything passes, formatting is committed, then push.

## Documents

The files in `docs/` are shared and committed. Keep them true.

- If your change alters behaviour that `docs/TRAILS.md` describes, change the document in the same pull request and say why.
- Record deliberate choices and deviations in `docs/DECISIONS.md`.
- Tick a task in your own task file (`docs/tasks/<name>.md`) when its "Done when" passes.
