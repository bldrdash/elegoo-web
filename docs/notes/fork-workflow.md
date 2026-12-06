# Working from the fork

This repository is a fork of [runnane/elegoo-web](https://github.com/runnane/elegoo-web).
The fork's `main` is upstream's `main` plus our own fixes, and it is the branch
we build and run from. This file exists only on the fork's `main`. Never put it
on a branch meant for an upstream pull request.

## Remotes

| Remote     | Repository                         | Use                                  |
| ---------- | ---------------------------------- | ------------------------------------ |
| `origin`   | `bldrdash/elegoo-web` (this fork)  | push everything here                 |
| `upstream` | `runnane/elegoo-web`               | fetch only (push URL is disabled)    |

A fresh clone of the fork needs the upstream remote added once:

```bash
git remote add upstream git@github.com:runnane/elegoo-web.git
git remote set-url --push upstream DISABLED
```

## Taking in upstream changes

```bash
git switch main
git fetch upstream
git merge upstream/main        # merge, never rebase: main is published
pnpm install && pnpm gates
git push origin main
```

Then rebuild and restart the container (`docker compose up -d --build`).

Once one of our fixes has been squash-merged upstream, the merge may conflict on
the files it touched. Upstream's version is the one to keep.

## Branches

- `main`: upstream plus our fixes. Deploy from this branch.
- `fix/*`, `feat/*`: one change each, branched from `upstream/main` rather than
  from our `main`, so any of them can become a clean upstream pull request.
  Merge each one into `main` to run it.

## Sending a change upstream (optional)

```bash
git switch fix/some-change
git fetch upstream && git rebase upstream/main   # this branch only, never main
pnpm gates
git push --force-with-lease origin fix/some-change
gh pr create --repo runnane/elegoo-web --base main --head bldrdash:fix/some-change
```

Upstream's conventions apply to these pull requests: a conventional commit
subject, `pnpm gates` green, and `MCP.md` / `README.md` updated with any surface
they document. See `AGENTS.md`.

## Files that stay local

The running deployment's `docker-compose.yml`, `elegoo-data/`,
`elegoo-model-cache/` and `.env` are never committed, because this fork is
public. `.env` is in `.gitignore`. The others are listed in each checkout's
`.git/info/exclude`, which is not versioned, so add them there in every new clone:

```bash
printf '%s\n' docker-compose.yml elegoo-data/ elegoo-model-cache/ >> .git/info/exclude
```

## GitHub Actions

Actions are disabled on the fork, so upstream's workflows (`ci`, `release`,
`publish`, `changelog`) never run here. Re-enable them in Settings → Actions if
the fork should run CI. Before doing that, check `release.yml` and `publish.yml`:
they push tags, releases and images.

## Later: private workflows in a companion repository

Everything in a public repository is public, `.github/` included. GitHub Actions
*secrets* are never exposed, but the workflow files themselves are. If we want
workflows that nobody else should read (building our image, deploying it to our
own hosts, anything naming internal infrastructure), keep them out of this fork
and put them in a separate **private** repository, e.g. `bldrdash/elegoo-web-ci`:

- The private repository holds only `.github/workflows/` (plus any scripts) and
  its Actions secrets.
- Its workflows check out the public fork and act on it:

  ```yaml
  on:
    workflow_dispatch:
    schedule:
      - cron: "0 4 * * *"
  jobs:
    build:
      runs-on: ubuntu-latest   # or a self-hosted runner on the LAN for deploys
      steps:
        - uses: actions/checkout@v4
          with:
            repository: bldrdash/elegoo-web
            ref: main
        # ... build, push the image, deploy ...
  ```

- The fork stays free of private files, so upstream merges and upstream
  pull requests never touch them.
- Hosted runners on a private repository use the account's Actions minutes
  (public repositories get them free), so private deploy jobs usually belong on
  a self-hosted runner anyway.

A workflow that only has to exist locally, never on GitHub, can instead be listed
in `.git/info/exclude`. GitHub never sees it, so it never runs there.
