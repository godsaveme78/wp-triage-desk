import { AgentRuntime, validateManifest, validateNetwork, validateLinks, loadPeerNetwork, isSecureUrl } from "./runtime/agent-runtime.js";
import { SYMPTOMS, offlineTriage, estimate } from "./data.js";

const $ = (id) => document.getElementById(id);
const state = { findings: [], symptom: "", request: "" };
let network = null, manifest = null, runtime = null;

function trace(text) {
  const li = document.createElement("li");
  li.textContent = `${new Date().toLocaleTimeString()} · ${text}`;
  $("trace").prepend(li);
}
function say(who, text, cls = "agent") {
  const div = document.createElement("div");
  div.className = `msg ${cls}`;
  div.innerHTML = `<div class="who"></div><div class="body"></div>`;
  div.querySelector(".who").textContent = who;
  div.querySelector(".body").textContent = text;
  $("chat").append(div);
  return div;
}
function renderPlan() {
  const ol = $("plan");
  ol.innerHTML = "";
  if (!state.findings.length) { ol.innerHTML = '<li class="empty">No findings yet. Run a triage above.</li>'; }
  for (const f of state.findings) {
    const li = document.createElement("li");
    li.innerHTML = `<span class="sev ${f.severity}"></span> <strong></strong> <span class="hint"></span><br><span class="check-step"></span>`;
    li.querySelector(".sev").textContent = f.severity;
    li.querySelector("strong").textContent = f.title;
    li.querySelector(".hint").textContent = `~${f.minutes} min · ${f.band} band`;
    li.querySelector(".check-step").textContent = f.firstCheck;
    ol.append(li);
  }
  const est = estimate(state.findings);
  $("estimate").textContent = est ? `Estimate: $${est.low}–$${est.high}. ${est.note}` : "";
}

// ---- Registered site actions (the grounded capabilities agents may call) ----
const actions = {
  get_site_state: {
    description: "Read the visitor's selected symptom, request text and current plan board. Read-only.",
    parameters: { type: "object", properties: {} }, effect: "read",
    handler: async () => ({ symptom: state.symptom, request: state.request, findings: state.findings, priceBandsUSD: { quick: 20, standard: 40, deep: 75 } }),
  },
  add_finding: {
    description: "Add one triage finding to the on-page recovery plan.",
    parameters: { type: "object", properties: {
      severity: { type: "string", enum: ["critical", "high", "medium"] },
      title: { type: "string" }, firstCheck: { type: "string" },
      minutes: { type: "integer" }, band: { type: "string", enum: ["quick", "standard", "deep"] },
    }, required: ["severity", "title", "firstCheck", "minutes", "band"] }, effect: "write",
    handler: async (a) => { state.findings.push(a); renderPlan(); return { planSize: state.findings.length }; },
  },
  set_plan: {
    description: "Replace the whole recovery plan with an ordered list of findings.",
    parameters: { type: "object", properties: { findings: { type: "array", items: { type: "object" } } }, required: ["findings"] }, effect: "write",
    handler: async (a) => { if (!Array.isArray(a.findings) || a.findings.some((f) => !f || typeof f.title !== "string" || typeof f.firstCheck !== "string")) throw new Error("set_plan findings must each have title and firstCheck"); state.findings = a.findings; renderPlan(); return { planSize: state.findings.length }; },
  },
  create_ticket: {
    description: "Draft a developer-ready support ticket from the current plan. The visitor confirms before it is created.",
    parameters: { type: "object", properties: { summary: { type: "string" } }, required: ["summary"] }, effect: "write",
    handler: async (a) => ({ ticket: buildTicket(a.summary) }),
  },
};

function buildTicket(summary = "") {
  const est = estimate(state.findings);
  const lines = [
    "Subject: WordPress triage — help needed",
    "",
    `Symptom: ${state.symptom || "(not selected)"}`,
    `Owner's description: ${state.request || "(none)"}`,
    summary ? `Agent summary: ${summary}` : "",
    "",
    "Prioritised plan from WP Triage Desk:",
    ...state.findings.map((f, i) => `${i + 1}. [${f.severity}] ${f.title} (~${f.minutes} min, ${f.band} band)\n   First check: ${f.firstCheck}`),
    "",
    est ? `Published-band estimate: $${est.low}–$${est.high} (final quote after seeing the site).` : "",
    "Please confirm scope, price and timeline before starting. I have not shared any passwords in this ticket.",
  ].filter(Boolean);
  $("ticket").value = lines.join("\n");
  return $("ticket").value;
}

// Runtime-owned write confirmation (spec: the runtime, not the model, owns it)
function confirmWrite({ name, args, destination }) {
  return new Promise((resolve) => {
    const dlg = $("confirm-dialog");
    $("confirm-text").textContent = `The agent wants to run "${name}" on ${destination || "this page"}. Review the exact arguments:`;
    $("confirm-args").textContent = JSON.stringify(args, null, 2);
    const done = (v) => { dlg.close(); trace(`consent ${v ? "granted" : "denied"}: ${name}`); resolve(v); };
    $("confirm-yes").onclick = () => done(true);
    $("confirm-no").onclick = () => done(false);
    dlg.showModal();
  });
}

function routerFromForm() {
  return { baseUrl: $("router-url").value.trim(), model: $("router-model").value.trim(), apiKey: $("router-key").value.trim() };
}

// ---- Boot: load + validate our own published artifacts ----
async function boot() {
  try {
    manifest = await (await fetch("./agent-manifest.json", { credentials: "omit" })).json();
    const entry = manifest.networks[0];
    network = await (await fetch(entry.hocon, { credentials: "omit" })).json();
    const links = await (await fetch("./links.json", { credentials: "omit" })).json();
    const errors = [...validateManifest(manifest), ...validateNetwork(network, entry.front_man), ...validateLinks(links)];
    $("conformance-badge").textContent = errors.length ? `Conformance: ${errors.length} problem(s)` : "Conformance: manifest + network valid ✓";
    trace(`loaded manifest + network "${entry.name}", front agent ${entry.front_man}, ${network.tools.length} agents/tools`);
    runtime = new AgentRuntime({ network, frontMan: entry.front_man, actions, confirmWrite, onTrace: (t) => trace(`${t.kind}: ${t.name}${t.effect ? " (" + t.effect + ")" : ""}`) });
  } catch (e) {
    $("conformance-badge").textContent = "Conformance check failed — serve over HTTP, not file://";
    trace(`boot error: ${e.message}`);
  }
  const saved = localStorage.getItem("wp-triage-byok");
  if (saved) {
    try { const p = JSON.parse(saved); $("router-url").value = p.baseUrl || $("router-url").value; $("router-model").value = p.model || $("router-model").value; $("router-key").value = p.apiKey || ""; $("key-status").textContent = "A saved key is loaded from this browser."; } catch { /* ignore */ }
  }
}

// ---- UI wiring ----
for (const s of SYMPTOMS) {
  const b = document.createElement("button");
  b.className = "chip"; b.textContent = s.label;
  b.onclick = () => { state.symptom = s.label; $("request").value = $("request").value || s.label; trace(`symptom selected: ${s.id}`); };
  $("symptoms").append(b);
}

$("run-offline").onclick = () => {
  state.request = $("request").value.trim();
  const r = offlineTriage(`${state.symptom} ${state.request}`);
  state.findings = r.findings.map(([severity, title, firstCheck, minutes, band]) => ({ severity, title, firstCheck, minutes, band }));
  renderPlan();
  say(`Offline rules → ${r.agent} (no LLM call)`, r.summary + "\n\nPlan board updated. Draft the ticket below, or connect a key and run the live network for reasoning over your answers.");
  trace(`offline triage via ${r.agent}: ${state.findings.length} findings`);
};

$("run-live").onclick = async () => {
  state.request = $("request").value.trim();
  if (!runtime) return say("Runtime", "Network not loaded yet. Serve this folder over HTTP and reload.", "error");
  const router = routerFromForm();
  if (!router.apiKey) return say("Live network", "Add an API key in section 3 first (Otari credits are offered to hackathon registrants), or use offline triage — it needs no key.", "error");
  say("You", state.request || state.symptom);
  try {
    const answer = await runtime.run(`${state.symptom}\n${state.request}`.trim(), router);
    say("wp_triage_front (live, your key)", answer);
  } catch (e) { say("Live network error", e.message, "error"); trace(`live error: ${e.message}`); }
};

$("make-ticket").onclick = async () => {
  if (!state.findings.length) return say("Ticket", "Run a triage first so the ticket has a plan.", "error");
  const ok = await confirmWrite({ name: "create_ticket", args: { findings: state.findings.length } });
  if (ok) { buildTicket(); say("Ticket", "Drafted below. Copy it to your developer. No passwords are included."); }
};
$("clear-plan").onclick = () => { state.findings = []; renderPlan(); $("ticket").value = ""; };

$("save-key").onclick = () => { if (!isSecureUrl($("router-url").value.trim())) { $("key-status").textContent = "Router URL must be HTTPS (loopback HTTP only for local development). Key not saved."; return; } localStorage.setItem("wp-triage-byok", JSON.stringify(routerFromForm())); $("key-status").textContent = "Saved in this browser only."; trace("BYOK profile saved (key not traced)"); };
$("delete-key").onclick = () => { localStorage.removeItem("wp-triage-byok"); $("router-key").value = ""; $("key-status").textContent = "Saved key deleted."; trace("BYOK profile deleted"); };

$("run-peer").onclick = async () => {
  const url = $("peer-url").value.trim();
  const ask = $("peer-request").value.trim() || "What do you offer?";
  if (!url) return;
  let origin;
  try { origin = new URL(url).origin; } catch { $("peer-out").textContent = "That is not a valid URL."; return; }
  const ok = await confirmWrite({ name: "contact_peer_origin", args: { origin, purpose: "fetch agent-manifest.json + network definition, run its front agent locally" } });
  if (!ok) { $("peer-out").textContent = "Peer contact declined. Nothing was fetched."; return; }
  try {
    const peer = await loadPeerNetwork(url);
    trace(`peer loaded: ${peer.entry.name} from ${peer.origin} (key not sent to peer)`);
    const router = routerFromForm();
    if (!router.apiKey) {
      $("peer-out").textContent = `Peer "${peer.entry.name}" validated ✓ Front agent: ${peer.entry.front_man}. Description: ${peer.entry.description || peer.network.metadata?.description || "(none)"}\nAdd a BYOK key to actually run it here.`;
      return;
    }
    const peerRuntime = new AgentRuntime({ network: peer.network, frontMan: peer.entry.front_man, actions: {}, confirmWrite, onTrace: (t) => trace(`peer ${t.kind}: ${t.name}`) });
    $("peer-out").textContent = await peerRuntime.run(ask, router);
  } catch (e) { $("peer-out").textContent = `Peer load failed (fail closed): ${e.message}`; trace(`peer error: ${e.message}`); }
};

$("run-check").onclick = async () => {
  const base = $("check-url").value.trim().replace(/\/?$/, "/");
  const out = $("check-out"); out.innerHTML = "";
  const add = (ok, text) => { const li = document.createElement("li"); li.className = ok ? "ok" : "bad"; li.textContent = `${ok ? "✓" : "✗"} ${text}`; out.append(li); };
  try {
    const mRes = await fetch(new URL("agent-manifest.json", base), { credentials: "omit" });
    add(mRes.ok, `agent-manifest.json reachable (HTTP ${mRes.status})`);
    add(!!mRes.headers.get("access-control-allow-origin"), "CORS header present so other sites' browsers can read it");
    const m = await mRes.json();
    const mErr = validateManifest(m);
    add(!mErr.length, mErr.length ? `Manifest problems: ${mErr.join("; ")}` : `Manifest valid: ${m.networks.length} network(s)`);
    try {
      const lRes = await fetch(new URL("links.json", base), { credentials: "omit" });
      if (lRes.ok) { const lErr = validateLinks(await lRes.json()); add(!lErr.length, lErr.length ? `links.json problems: ${lErr.join("; ")}` : "links.json valid (peer-network link map)"); }
      else add(false, `links.json missing (HTTP ${lRes.status}) — spec lists it as a minimum public file`);
    } catch { add(false, "links.json could not be read (CORS or network)"); }
    for (const n of m.networks || []) {
      const net = await (await fetch(new URL(n.hocon, base), { credentials: "omit" })).json();
      const nErr = validateNetwork(net, n.front_man);
      add(!nErr.length, nErr.length ? `${n.name}: ${nErr.join("; ")}` : `${n.name}: network valid, front agent ${n.front_man}, ${net.tools.length} agents/tools`);
    }
  } catch (e) { add(false, `Check failed: ${e.message} (CORS or network — the site must serve public artifacts with Access-Control-Allow-Origin)`); }
};

boot();
renderPlan();
