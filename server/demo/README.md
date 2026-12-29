# Silk Reader static demo

The demo bundles sample posts and media with the reader UI. It runs entirely in
the browser. Reloading resets the session. It needs no database, API keys for
content providers, collectors or running Silk server.

## Build and check locally

From the repository root, use the Node.js version in [`.nvmrc`](../../.nvmrc).

```sh
npm ci --prefix server
npm run build:demo --prefix server
npx --yes wrangler@4.158.0 deploy --dry-run --config server/demo/wrangler.jsonc
```

Only `server/demo/dist/` contains publishable files. Keep all examples synthetic
and place local assets in [`public/`](public/). The [response headers](public/_headers)
block API calls, streaming connections, frames and third-party assets. Import
new sample data at build time. Keep each asset under 25 MiB.

To run the same browser test as CI, run these commands from the repository
root. Replace the Chrome path if your executable has a different name.

```sh
npm install --prefix server/demo --no-save --package-lock=false --ignore-scripts --no-audit --no-fund playwright-core@1.66.1
CHROME_PATH="$(command -v google-chrome)" node server/demo/smoke.mjs
```

For a loopback-only check, run the following command and open the URL printed
by Wrangler. Stop it with Ctrl+C.

```sh
npx --yes wrangler@4.158.0 dev --local --ip 127.0.0.1 --config server/demo/wrangler.jsonc
```

Open a post and reload its detail URL to check the SPA fallback. In the browser
network panel, verify that only local static files load and there are no API
requests or content policy violations.

## Production setup for maintainers

The [demo workflow](../../.github/workflows/demo.yml) publishes to Cloudflare
Workers Static Assets on pushes to `main` in `guanyum/silkreader` only.
Feature branches, pull requests and tags have no demo deployments. The
[Wrangler configuration](wrangler.jsonc) disables version URLs. Leave Cloudflare
Git integration disconnected to avoid a second deployment trigger.

Before the first production merge, configure the following once.

1. Choose a Cloudflare account with a `workers.dev` subdomain. Check that the
   name `silkreader-demo` is free or already belongs to this demo. The production
   address will be `https://silkreader-demo.<account-subdomain>.workers.dev`.
2. In GitHub, create the `demo-production` environment. Under deployment branches
   and tags, allow only the branch `main`.
3. Set the environment secrets `CLOUDFLARE_ACCOUNT_ID` and
   `CLOUDFLARE_API_TOKEN`. Follow [Cloudflare's CI instructions](https://developers.cloudflare.com/workers/ci-cd/external-cicd/github-actions/)
   and limit the token to the target account and Workers deployment privileges.
   Keep credentials out of the source tree, Vite variables and build artifacts.

The build job produces a short-lived static artifact. A separate job checks
that the commit is still at the tip of `main` before publishing. Only the final
deploy step receives the Cloudflare credentials. After a successful run, repeat
the browser checks on the production address.
