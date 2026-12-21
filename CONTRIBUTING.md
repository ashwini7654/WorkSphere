# Contributing to WorkSphere

This repository uses feature branches, Conventional Commits, pull requests, code owners, and deterministic prompt evaluations.

## Branch Strategy

- Keep `main` protected and always green.
- Branch from `main` using descriptive names:
  - `feature/<topic>` — new features or assessment phases (e.g. `feature/openapi-docs`)
  - `fix/<topic>` — bug fixes
  - `chore/<topic>` — tooling, docs, or dependency updates
  - `ai/<artifact>-<version>` — prompt, tool schema, or agent workflow changes
- Delete merged branches after confirming `main` is updated.

## Commit Conventions

Use short, imperative [Conventional Commits](https://www.conventionalcommits.org/):

- `feat(scope): add ...`
- `fix(scope): prevent ...`
- `test(scope): cover ...`
- `docs(scope): document ...`
- `chore(scope): configure ...`

Never commit `.env` files, API keys, credentials, exported task data, or real personal data.

## Pull Request Workflow

1. Rebase or merge the latest `main` into your branch and resolve any conflicts locally.
2. Run the required checks before opening or updating a PR:
   ```bash
   npm test
   npm run typecheck
   npm run lint
   npm run eval:prompts
   ```
3. Fill out the PR template completely. Changes touching `ai/`, `apps/api/src/ai.ts`, `apps/api/src/tools.ts`, `apps/api/src/followups.ts`, or `apps/analytics/worksphere/recommend.py` must complete the **AI / Prompt / Tool Change Review** section with before/after examples and a rollback target.
4. Request review from the owners listed in [.github/CODEOWNERS](.github/CODEOWNERS).
5. Squash or merge only after checks pass and review comments are resolved.

## Conflict Resolution

```bash
git fetch origin
git checkout feature/<topic>
git rebase origin/main
# Resolve conflicts carefully, then stage resolved files:
git add <resolved-files>
git rebase --continue
# Re-run checks before pushing:
npm test && npm run typecheck && npm run eval:prompts
git push --force-with-lease
```

Prefer resolving conflicts in the feature branch rather than directly on `main`. Never use `--force` without `--with-lease` on shared branches.

## Recommended GitHub Branch Protection (`main`)

Repository-side templates cannot toggle GitHub UI settings automatically. Configure the following under **Settings → Branches → Branch protection rules** for `main`:

- Require a pull request before merging (at least 1 approval, dismiss stale approvals on new commits).
- Require review from Code Owners.
- Require status checks to pass before merging (once CI workflows are enabled in Assessment 11).
- Require branches to be up to date before merging.
- Disallow force pushes and branch deletions.
- Require conversation resolution before merging.
