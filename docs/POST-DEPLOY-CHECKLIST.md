# Post-deploy verification checklist — WP Triage Desk

Run this immediately after deploying the repository root to an HTTPS static
host, and again before recording the demo and before submitting. If any item
fails, do not submit yet: fix the host/headers, redeploy, rerun from the top.

## GitHub Pages CORS caveat (read first)

GitHub Pages **ignores `_headers`** (that file is Netlify / Cloudflare Pages
syntax) and offers no custom response-header configuration. The spec needs
`Access-Control-Allow-Origin` on the public JSON artifacts so other agentic
websites can fetch the manifest/network from a browser. Therefore:

- `.nojekyll` at the publish root is mandatory, otherwise `.well-known/` is
  dropped by Jekyll processing.
- After a GitHub Pages deploy, the curl checks below **must prove**
  `Access-Control-Allow-Origin: *` on `agent-manifest.json`,
  `wp_triage.network.json`, `links.json` and
  `.well-known/nsdeploy/site.json`. Do not assume it; prove it.
- If the header is absent on GitHub Pages, that host is disqualified for the
  submission demo URL: peer sites cannot load the network cross-origin.
  Move the demo deployment to Netlify or Cloudflare Pages (where `_headers`
  applies) or Vercel (`vercel.json`), keeping the GitHub repo as the
  open-source link. The repo and the demo URL do not have to be the same host.

## 1. HTTP status, content types, CORS (curl)

Replace `BASE` with the deployed URL, no trailing slash. For a GitHub Pages
project site, `BASE=https://<user>.github.io/<repo>`.

```bash
BASE=https://EXAMPLE.netlify.app   # <- real deployed URL
for p in / /index.html /styles.css /app.js /data.js /runtime/agent-runtime.js \
         /agent-manifest.json /wp_triage.network.json /links.json \
         /.well-known/nsdeploy/site.json /wp_triage/ /favicon.svg; do
  echo "== $p"; curl -sI "$BASE$p" | grep -iE '^HTTP/|^content-type:|^access-control-allow-origin:'
done
```

- [ ] Every path returns **HTTP 200** (`/wp_triage` without slash may
      redirect to `/wp_triage/`).
- [ ] `*.json` → `Content-Type: application/json` (charset allowed).
- [ ] `/` → `text/html`; `app.js` / `agent-runtime.js` → `text/javascript`
      (or `application/javascript`); `styles.css` → `text/css`.
- [ ] `agent-manifest.json`, `wp_triage.network.json`, `links.json`,
      `.well-known/nsdeploy/site.json` → **`Access-Control-Allow-Origin: *`**.

Cross-origin proof (simulates a peer site's browser fetch):

```bash
curl -sI -H "Origin: https://peer.example" "$BASE/agent-manifest.json" \
  | grep -iE '^HTTP/|^access-control-allow-origin:'
```

- [ ] Response still 200 with `Access-Control-Allow-Origin: *`.

## 2. Manifest and network content

```bash
curl -s "$BASE/agent-manifest.json"
curl -s "$BASE/wp_triage.network.json" | head -c 600
curl -s "$BASE/links.json"
```

- [ ] Manifest declares network `wp_triage`, front agent `wp_triage_front`,
      definition `./wp_triage.network.json`, router and peer policy.
- [ ] Network definition parses as JSON, 5 agents, no localhost/private
      paths, no key material.
- [ ] `links.json` binds `wp_triage`.

## 3. Browser behaviour (clean/private window)

- [ ] `BASE/` loads; badge "Conformance: manifest + network valid ✓" appears.
- [ ] Symptom "Redirects, spam pages…" → **Triage now (offline)** → plan
      board fills, backup/snapshot finding first, $ estimate appears.
- [ ] **Draft developer ticket** → confirmation dialog → ticket filled.
- [ ] Section 5 checker with `BASE/` → every line ✓ (including links.json).
- [ ] Section 4 peer with `BASE/wp_triage` → consent dialog names the origin
      → Yes → "validated ✓" without a key. For the strongest interoperability
      proof, repeat from a second deployed origin and screenshot the consent
      dialog.
- [ ] Live mode with a real Otari/OpenRouter key: one full run (delegation +
      write confirmation + plan filled). The key must not appear in any
      screenshot or video frame.

## 4. Submission hygiene

- [ ] Site stays free and public, no login, until judging ends
      (18 Jan 2027 PT). Do not delete or rename after submitting.
- [ ] Record the final demo URL, manifest URL, repo URL and verification
      date in the Devpost draft before pasting.
- [ ] Demo video < 2:00, entrant's own voice, public on YouTube, no AI
      narration, no API key visible.
