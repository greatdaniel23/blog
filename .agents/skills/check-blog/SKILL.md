---
name: check-blog
description: Check the Astro blog's production build, type diagnostics, Marketing Lab tests, and local D1-backed HTTP responses. Use when asked to verify this repository or its cloud development setup.
---

# Check the blog

Use the existing checkout. Each cloud task already has an isolated workspace. Create a worktree only if the user explicitly requests one.

## Check the source

Run the check from the repository root (`/workspace/blog` in Codex Cloud).

```sh
node scripts/check-repo.mjs
```

Use the installed Node.js and locked development dependencies. On a fresh checkout, install them with `npm ci --include=dev --no-audit --no-fund --cache "${TMPDIR:-/tmp}/blog-npm-cache"`. The script runs the Marketing Lab assertions, Astro diagnostics, and the production build. It prints a result for each and exits nonzero if any fails. Report all three outcomes and the diagnostic error count.

## Check a running blog

In the prepared cloud environment, the install script initializes local D1 with `schema.sql`, sample posts, and gallery entries. It also writes the local Astro configuration. Start the server from the repository root in a persistent shell.

```sh
export XDG_CONFIG_HOME="$PWD/.wrangler/config"
export ASTRO_TELEMETRY_DISABLED=1 WRANGLER_SEND_METRICS=false
npm run dev -- --config .wrangler/astro.local.mjs --host 0.0.0.0 --port 4321
```

Reuse the blog server if it is already running. Once Astro reports ready, run the following from a second shell. If Astro selected another port, pass that port after `--smoke`.

```sh
node scripts/check-repo.mjs --smoke 4321
```

The smoke check reads the Marketing Lab page, published posts API, and RSS feed. It requires at least one published local post and checks that the feed links to the latest one. The local workflow uses emulated Cloudflare storage. Hosted AI, Vectorize, and deployment require separate configuration.
