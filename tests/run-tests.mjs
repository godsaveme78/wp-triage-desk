// Tests: spec conformance of public artifacts, offline mode (no network,
// no key), BYOK with a mock provider (key must not leak), peer loading with
// a mock peer origin, fail-closed validation, budgets, and the local server.
// No real network calls and no real keys. Run: node tests/run-tests.mjs
import { readFile, access } from "node:fs/promises";
import { spawn } from "node:child_process";
import assert from "node:assert";
import { validateManifest, validateNetwork, validateLinks, validateArgs, AgentRuntime, loadPeerNetwork } from "../runtime/agent-runtime.js";
import { offlineTriage, estimate, SYMPTOMS } from "../data.js";

let pass = 0, fail = 0;
async function test(name, fn) {
  try { await fn(); pass++; console.log(`  ok   ${name}`); }
  catch (e) { fail++; console.log(`  FAIL ${name}: ${e.message}`); }
}
const read = (rel) => readFile(new URL(rel, import.meta.url), "utf8");
const manifest = JSON.parse(await read("../agent-manifest.json"));
const entry = manifest.networks[0];
const network = JSON.parse(await read(`../${entry.hocon.replace("./", "")}`));
const links = JSON.parse(await read("../links.json"));

console.log("conformance: public artifacts");
await test("manifest validates (name/front_man/hocon, llm_router, peer_policy)", () => assert.deepEqual(validateManifest(manifest), []));
await test("network validates (5 agents, metadata, schemas, no cycles)", () => {
  assert.deepEqual(validateNetwork(network, entry.front_man), []);
  assert.equal(network.tools.length, 5);
  assert.ok(network.tools.every((t) => t.instructions && t.function.description && t.function.parameters.type === "object"));
});
await test("links.json validates and binds wp_triage", () => {
  assert.deepEqual(validateLinks(links), []);
  assert.ok("wp_triage" in links.networks);
});
await test("manifest/network/links agree on names and actions", () => {
  assert.equal(entry.name, "wp_triage");
  assert.equal(entry.front_man, network.tools[0].name);
  assert.equal(entry.hocon, "./wp_triage.network.json");
  const websiteRefs = network.tools[0].tools.filter((r) => r.startsWith("website_")).map((r) => r.slice(8));
  assert.deepEqual(websiteRefs.sort(), [...manifest.actions.agentTools].sort());
  assert.equal(manifest.agent_mcp.available, false);
});
await test("no localhost/file/private path/key material in public artifacts", async () => {
  for (const f of ["agent-manifest.json", "wp_triage.network.json", "links.json", "index.html", "app.js", "data.js"]) {
    const body = await read(`../${f}`);
    assert.doesNotMatch(body, /\/home\/|\/tmp\/|file:\/\/(?!")|sk-[A-Za-z0-9]{16,}|Bearer [A-Za-z0-9._-]{16,}/, f);
    if (f.endsWith(".json")) assert.doesNotMatch(body, /localhost|127\.0\.0\.1/, f);
  }
});
await test("index.html uses only relative asset paths (subpath-safe)", async () => {
  const html = await read("../index.html");
  for (const m of html.matchAll(/(?:href|src)="([^"]+)"/g)) assert.ok(m[1].startsWith("./"), m[1]);
  for (const f of ["styles.css", "app.js", "data.js", "runtime/agent-runtime.js", "favicon.svg", ".nojekyll", "_headers", "vercel.json", "wp_triage/index.html", ".well-known/nsdeploy/site.json"]) {
    await access(new URL(`../${f}`, import.meta.url));
  }
});
await test("deploy headers cover every public artifact (Netlify/CF + Vercel)", async () => {
  const headers = await read("../_headers");
  const vercel = JSON.parse(await read("../vercel.json"));
  for (const a of ["/agent-manifest.json", "/wp_triage.network.json", "/links.json", "/.well-known/nsdeploy/site.json"]) {
    assert.ok(headers.includes(a), `_headers missing ${a}`);
  }
  assert.match(headers, /Access-Control-Allow-Origin: \*/);
  assert.ok(JSON.stringify(vercel).includes("Access-Control-Allow-Origin"));
});

console.log("validation fails closed (spec section 6)");
const agent = (name, tools = []) => ({ name, instructions: "x", function: { description: "d", parameters: { type: "object", properties: { request: { type: "string" } }, required: ["request"] } }, tools });
const net = (tools) => ({ metadata: { description: "t" }, tools });
await test("unknown tool ref / duplicate / bad front / missing metadata rejected", () => {
  assert.ok(validateNetwork(net([agent("a", ["ghost"])]), "a").length);
  assert.ok(validateNetwork(net([agent("a"), agent("a")]), "a").length);
  assert.ok(validateNetwork(network, "no_such_front").length);
  assert.ok(validateNetwork({ tools: [agent("a")] }, "a").length);
});
await test("composition cycle and toolbox definition rejected", () => {
  assert.ok(validateNetwork(net([agent("a", ["b"]), agent("b", ["a"])]), "a").some((e) => /cycle/.test(e)));
  assert.ok(validateNetwork(net([agent("a"), { name: "w", toolbox: "w" }]), "a").some((e) => /toolbox/.test(e)));
});
await test("manifest without front_man/hocon/router/policy rejected; http peer ref rejected", () => {
  assert.ok(validateManifest({ networks: [{ name: "x" }] }).length >= 3);
  assert.ok(validateNetwork(net([agent("a", ["http://peer.example/net"])]), "a").length);
  assert.deepEqual(validateNetwork(net([agent("a", ["https://peer.example/net", "website_get_state"])]), "a"), []);
});
await test("links with http binding rejected", () => assert.ok(validateLinks({ version: 1, networks: { n: { p: "http://peer.example/x" } } }).length));
await test("argument schema validation (required/enum/type)", () => {
  const schema = { type: "object", properties: { severity: { type: "string", enum: ["critical"] }, minutes: { type: "integer" } }, required: ["severity", "minutes"] };
  assert.deepEqual(validateArgs(schema, { severity: "critical", minutes: 5 }), []);
  assert.ok(validateArgs(schema, { severity: "low", minutes: 1.5 }).length >= 2);
  assert.ok(validateArgs(schema, {}).length >= 2);
});

console.log("offline mode: no network, no key");
await test("offline triage routes all symptoms, backup first, fetch never touched", async () => {
  const realFetch = globalThis.fetch;
  globalThis.fetch = () => { throw new Error("network used in offline mode"); };
  try {
    for (const s of SYMPTOMS) {
      const r = offlineTriage(s.label);
      assert.ok(r.findings.length >= 4, s.id);
      assert.match(r.findings[0][1], /backup|snapshot/i, s.id);
    }
    assert.equal(offlineTriage("visitors redirected to spam, unknown admin").agent, "security_scout");
    assert.equal(offlineTriage("").agent, "wp_triage_front");
  } finally { globalThis.fetch = realFetch; }
  const dataSrc = await read("../data.js");
  assert.doesNotMatch(dataSrc, /fetch\(|localStorage|XMLHttpRequest/);
});
await test("estimate uses published bands, ignores unknown band", () => {
  assert.deepEqual([estimate([{ band: "quick" }, { band: "deep" }]).low, estimate([{ band: "quick" }, { band: "deep" }]).high], [75, 95]);
  assert.equal(estimate([{ band: "bogus" }]), null);
  assert.equal(estimate([]), null);
});

// ---- BYOK mock provider ----
const KEY = "test-key-DO-NOT-LEAK-12345";
function mockRouter(script) {
  const calls = [];
  let i = 0;
  const fetchImpl = async (url, opts = {}) => {
    calls.push({ url, opts });
    const msg = script[Math.min(i++, script.length - 1)];
    return { ok: true, status: 200, json: async () => ({ choices: [{ message: msg }] }) };
  };
  return { calls, fetchImpl };
}
const toolCall = (name, args) => ({ role: "assistant", content: null, tool_calls: [{ id: `c${Math.random()}`, type: "function", function: { name, arguments: typeof args === "string" ? args : JSON.stringify(args) } }] });
const finding = { severity: "critical", title: "Snapshot first", firstCheck: "Full backup", minutes: 15, band: "standard" };
function makeRuntime(script, { confirm = async () => true, maxTotalCalls } = {}) {
  const written = [], traces = [];
  const { calls, fetchImpl } = mockRouter(script);
  const runtime = new AgentRuntime({
    network, frontMan: entry.front_man, fetchImpl, confirmWrite: confirm,
    onTrace: (t) => traces.push(t), ...(maxTotalCalls ? { maxTotalCalls } : {}),
    actions: {
      get_site_state: { description: "read", parameters: { type: "object", properties: {} }, effect: "read", handler: async () => ({ symptom: "hacked" }) },
      add_finding: { description: "write", parameters: { type: "object", properties: { severity: { type: "string", enum: ["critical", "high", "medium"] }, title: { type: "string" }, firstCheck: { type: "string" }, minutes: { type: "integer" }, band: { type: "string", enum: ["quick", "standard", "deep"] } }, required: ["severity", "title", "firstCheck", "minutes", "band"] }, effect: "write", handler: async (a) => { written.push(a); return { planSize: written.length }; } },
    },
  });
  return { runtime, calls, written, traces };
}
const router = { baseUrl: "https://router.example/v1", model: "mock-model", apiKey: KEY };

console.log("BYOK mock provider");
await test("live run delegates, writes after consent, key only in router Authorization header", async () => {
  const { runtime, calls, written, traces } = makeRuntime([
    toolCall("delegate_security_scout", { request: "redirects to spam" }),
    { role: "assistant", content: "Likely compromise; contain first." },
    toolCall("website_add_finding", finding),
    { role: "assistant", content: "Plan updated." },
  ]);
  const answer = await runtime.run("visitors redirected to spam", router);
  assert.equal(answer, "Plan updated.");
  assert.equal(written.length, 1);
  assert.ok(calls.length >= 3);
  for (const c of calls) {
    assert.ok(c.url.startsWith("https://router.example/v1/chat/completions"), c.url);
    assert.equal(c.opts.headers.Authorization, `Bearer ${KEY}`);
    assert.ok(!c.opts.body.includes(KEY), "key leaked into request body/prompt");
    assert.equal(c.opts.credentials, "omit");
  }
  assert.ok(!JSON.stringify(traces).includes(KEY), "key leaked into trace");
  assert.ok(traces.some((t) => t.kind === "router" && t.name === "https://router.example"));
});
await test("declined write never reaches the handler", async () => {
  const { runtime, written } = makeRuntime([
    toolCall("website_add_finding", finding),
    { role: "assistant", content: "Understood, nothing changed." },
  ], { confirm: async () => false });
  await runtime.run("hack", router);
  assert.equal(written.length, 0);
});
await test("undeclared tool, malformed JSON args, invalid enum args all fail closed", async () => {
  for (const bad of [
    toolCall("website_create_ticket", { summary: "x" }), // registered nowhere here + not offered as schema
    toolCall("delegate_quote_planner", "{not json"),
    toolCall("website_add_finding", { ...finding, severity: "low" }),
  ]) {
    const { runtime, written, calls } = makeRuntime([bad, { role: "assistant", content: "recovered" }]);
    const answer = await runtime.run("hack", router);
    assert.equal(answer, "recovered");
    assert.equal(written.length, 0);
    const toolMsg = JSON.parse(calls[1].opts.body).messages.find((m) => m.role === "tool");
    assert.match(toolMsg.content, /"status":"error"/);
  }
});
await test("http (non-loopback) router refused before any fetch; key not sent", async () => {
  const { runtime, calls } = makeRuntime([{ role: "assistant", content: "x" }]);
  await assert.rejects(() => runtime.run("hack", { ...router, baseUrl: "http://router.example/v1" }), /HTTPS/);
  assert.equal(calls.length, 0);
});
await test("over-budget run stops with a visible error", async () => {
  const loop = toolCall("website_get_site_state", {});
  const { runtime, calls } = makeRuntime([loop, loop, loop, loop, loop], { maxTotalCalls: 3 });
  await assert.rejects(() => runtime.run("hack", router), /budget/);
  assert.equal(calls.length, 3);
});
await test("app.js stores key only in origin localStorage, never traces/logs it", async () => {
  const app = await read("../app.js");
  assert.match(app, /localStorage\.setItem\("wp-triage-byok"/);
  assert.match(app, /localStorage\.removeItem\("wp-triage-byok"\)/);
  for (const m of app.matchAll(/(?:trace|console\.\w+)\(([^)]*)\)/g)) {
    assert.doesNotMatch(m[1], /apiKey|router-key/, m[0]);
  }
});

console.log("peer loading (mock second origin)");
await test("peer manifest+network fetched without key/credentials; exact-name match enforced", async () => {
  const peerManifest = { networks: [{ name: "partner_net", front_man: "partner_front", hocon: "./partner_net.network.json" }], llm_router: { base_url: "https://api.otari.ai/api/v1" }, peer_policy: { mode: "closed" }, allowed_peers: [] };
  const peerNetwork = net([agent("partner_front")]);
  const seen = [];
  const fetchImpl = async (url, opts = {}) => {
    seen.push({ url, opts });
    const body = url.endsWith("agent-manifest.json") ? peerManifest : peerNetwork;
    return { ok: true, status: 200, json: async () => body };
  };
  const peer = await loadPeerNetwork("https://partner.example/agents/partner_net", fetchImpl);
  assert.equal(peer.entry.name, "partner_net");
  assert.equal(seen[0].url, "https://partner.example/agents/agent-manifest.json");
  for (const c of seen) {
    assert.equal(c.opts.credentials, "omit");
    assert.ok(!JSON.stringify(c.opts).includes(KEY));
    assert.ok(!c.opts.headers?.Authorization);
  }
  await assert.rejects(() => loadPeerNetwork("https://partner.example/agents/other_net", fetchImpl), /no network named/);
  await assert.rejects(() => loadPeerNetwork("http://partner.example/partner_net", fetchImpl), /HTTPS/);
});

console.log("local server (serve.mjs)");
await test("pages and JSON serve 200 with correct content-type and CORS on artifacts", async () => {
  const port = 18087;
  const proc = spawn(process.execPath, ["serve.mjs"], { cwd: new URL("..", import.meta.url).pathname, env: { ...process.env, PORT: String(port) }, stdio: "ignore" });
  try {
    let up = false;
    for (let i = 0; i < 50 && !up; i++) {
      try { up = (await fetch(`http://127.0.0.1:${port}/`)).ok; } catch { await new Promise((r) => setTimeout(r, 100)); }
    }
    assert.ok(up, "server did not start");
    for (const [path, type, cors] of [
      ["/", "text/html", false], ["/index.html", "text/html", false],
      ["/styles.css", "text/css", false], ["/app.js", "text/javascript", false],
      ["/runtime/agent-runtime.js", "text/javascript", false],
      ["/agent-manifest.json", "application/json", true],
      ["/wp_triage.network.json", "application/json", true],
      ["/links.json", "application/json", true],
      ["/.well-known/nsdeploy/site.json", "application/json", true],
      ["/wp_triage/", "text/html", false], ["/favicon.svg", "image/svg+xml", false],
    ]) {
      const res = await fetch(`http://127.0.0.1:${port}${path}`);
      assert.equal(res.status, 200, path);
      assert.ok((res.headers.get("content-type") || "").startsWith(type), `${path}: ${res.headers.get("content-type")}`);
      if (cors) assert.equal(res.headers.get("access-control-allow-origin"), "*", path);
      await res.text();
    }
    assert.equal((await fetch(`http://127.0.0.1:${port}/nope.json`)).status, 404);
  } finally { proc.kill(); }
});

console.log(`\n${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
