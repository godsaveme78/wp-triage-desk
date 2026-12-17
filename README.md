# WP Triage Desk

An open agentic website for the first hour of a broken WordPress site.

Five browser-run agents triage a hacked, down, slow or locked-out WordPress
site, build a recovery plan on the page, estimate effort from published price
bands ($20 quick fix / $40 standard / $75 deep cleanup), and draft a
developer-ready ticket. Your key, your model, no passwords asked.

Built for the Open Agentic Web Challenge (Cognizant AI Lab / MIT NANDA /
Mozilla Otari) by Diyal Ferdiyal, a freelance WordPress developer from
Indonesia working with small-business clients since 2021.

## What it does

A visitor picks a symptom — white screen, spam redirects, slowness,
WooCommerce checkout failures, wp-admin lockout — and describes it in their
own words. The published agent network `wp_triage` runs entirely in their
browser: a front agent (`wp_triage_front`) delegates to security, speed,
recovery and quote specialists, reads page state through a registered read
action, and writes findings to an on-page recovery plan board through
registered write actions that the runtime confirms with the visitor before
executing. Findings are ordered by risk, backup first, each with a first
check and a time estimate.

It never asks for passwords and says plainly what it cannot do: it triages
and plans, it does not log into your site or remove malware for you.

## Open agentic website artifacts

This repository root is the deployable static site (no build step, no
backend, no secrets):

| File | Purpose |
| --- | --- |
| `index.html` | The agentic website UI |
| `agent-manifest.json` | Declares the `wp_triage` network, front agent, router and peer policy |
| `wp_triage.network.json` | Resolved declarative network: 5 agents, JSON-Schema parameters, `website_*` site-action references |
| `links.json` | Peer-network link map |
| `runtime/agent-runtime.js` | Self-contained browser runtime (validation, budgets, consent, BYOK, peer loading) |
| `app.js`, `data.js`, `styles.css` | UI wiring, offline rules triage, styling |
| `.well-known/nsdeploy/site.json` | Optional discovery metadata |
| `wp_triage/index.html` | Info page at the network URL `<base>/wp_triage` |
| `_headers` / `vercel.json` / `.nojekyll` | Host config for Netlify/Cloudflare Pages, Vercel, GitHub Pages |

Other agentic websites can call `wp_triage` at `<base>/wp_triage` with the
manifest at `<base>/agent-manifest.json`. The page can also load a peer
network by URL after explicit consent, running it locally on the visitor's
key — the key never goes to the peer, and private context is deny-by-default.

## Trust boundaries (the runtime, not the prompt)

- Validates the agent graph before any model call; duplicate agents, unknown
  references, invalid front agent and composition cycles are rejected.
- Bounds steps, delegation depth, total model calls and elapsed time.
- Validates tool arguments against their schemas and enforces each agent's
  declared tool list.
- Asks the visitor before any write and before any contact with a peer origin
  (consent names the exact origin).
- Fails closed with visible errors; traces agents, actions and consent
  decisions without secrets.
- Inference is bring-your-own-key (Mozilla Otari by default, any
  OpenAI-compatible router). The key stays in the visitor's browser and is
  sent only to the router they chose over HTTPS.

## Offline mode and conformance checker

An offline rules mode, clearly labelled as not an LLM, runs the same plan
board and ticket flow with no key at all, so the product works before anyone
pastes a credential. The page also ships a free conformance checker: paste
any agentic site's base URL and it fetches the manifest, link map and network
definition and reports spec problems in plain language.

## Run locally

```bash
node serve.mjs          # http://127.0.0.1:8087/
node tests/run-tests.mjs
```

The test suite covers artifact conformance, offline mode with networking
disabled, a mock BYOK provider (proving the key only reaches the chosen
router), mock peer loading (proving the key never reaches the peer),
fail-closed validation, budgets, and the local server's content types and
CORS headers. No real network calls, no real keys.

## Deploy

Deploy this repository root as-is to any HTTPS static host. All asset paths
are relative, so subpath hosting (e.g. GitHub Pages project sites) works.
`.nojekyll` must stay at the root so `.well-known/` is served on GitHub
Pages. Note: GitHub Pages ignores `_headers`, so CORS on the JSON artifacts
must be verified after deploy — see `docs/POST-DEPLOY-CHECKLIST.md`. If
`Access-Control-Allow-Origin` is missing there, use Netlify or Cloudflare
Pages, where `_headers` applies directly.

## Honest status

- Live mode follows the OpenAI-compatible chat-completions + tool-calls
  format; it has been verified against a mock provider in tests. A run with
  a real provider key is part of the pre-submission checklist.
- The offline mode is deterministic rules, not an LLM, and is labelled so.
- No backend, no accounts, no analytics; nothing leaves the visitor's
  browser except calls to the router they configured.

## AI assistance disclosure

Built with AI coding assistance under the author's direction, based on his
own WordPress support practice and pricing. The agent instructions, triage
content and product decisions are the author's. At runtime the agents use
the visitor's own chosen model and key; the offline mode uses no AI.

## License

MIT — see `LICENSE`.
