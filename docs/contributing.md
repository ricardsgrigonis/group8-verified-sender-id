# Contributing

This is a university proof of concept. Keep changes focused, testable, and reproducible in Docker Compose.

## Branch model

- **`main`**: latest accepted, runnable milestone. Do not use for unfinished features.
- **`milestone/m1`, `milestone/m2`, ...**: milestone integration branches created from the latest accepted `main`.
- **`feature/m1-besu-network`, `feature/m1-api-db`, `fix/m1-cache-sync`**: short-lived branches based on the current milestone branch. Submit a pull request into that milestone branch.
- When a milestone passes its acceptance tests and Docker smoke checks, merge its integration branch into `main` via a reviewed pull request.

Avoid long-lived per-person branches and avoid direct pushes to `main` for feature work. Keep branch names descriptive and limited in scope.

## Starting an M1 contribution

```bash
git fetch origin
git switch milestone/m1
git pull --ff-only
git switch -c feature/m1-your-task

# Make changes, run tests, commit.

git push -u origin feature/m1-your-task
```

On GitHub, open a pull request with **base** `milestone/m1` and **compare** `feature/m1-your-task`. Document affected components, test commands and outcomes, and configuration changes. Do not merge a broken Docker stack into the milestone branch.

## Required checks

At minimum for contract-related changes:

```bash
docker compose config --quiet
docker compose build hardhat-node
docker compose run --rm contract-tests
```

If network/deployment behavior changes, start the local node and run `contract-deploy`. Once new M1 services are introduced, use the documented Compose smoke checks for each affected service.

When changing dependencies, update and commit `pnpm-lock.yaml` in the same pull request; do not weaken `--frozen-lockfile` checks. Include safe examples for new environment variables in `.env.example`. Never commit real keys, credentials or personal KYB evidence.

## Review and merge

- Prefer small PRs with clear acceptance criteria.
- Keep Docker Compose startup working at each milestone.
- Use code review when possible and resolve CI failures before merging.
- Do not force-push shared integration branches.
- Document any externally visible behavior change in the project README or relevant developer documentation.
