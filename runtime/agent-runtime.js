// WP Triage Desk browser runtime — original implementation of the Open
// Agentic Web MVP profile (0.2/0.3): declarative JSON network, browser
// execution, pluggable BYOK inference, consent-gated peer loading.
// The visitor's key is sent only to the visitor-selected HTTPS router,
// never to a peer site, and never written into manifests, prompts or traces.

const LOOPBACK = ["localhost", "127.0.0.1", "[::1]"];

export function isSecureUrl(value) {
  try {
    const u = new URL(value);
    if (u.username || u.password) return false;
    return u.protocol === "https:" || (u.protocol === "http:" && LOOPBACK.includes(u.hostname));
  } catch { return false; }
}

function hasForbiddenSubstitution(value) {
  if (typeof value === "string") return value.includes("${") || /^(file|javascript|data):/i.test(value);
  if (Array.isArray(value)) return value.some(hasForbiddenSubstitution);
  if (value && typeof value === "object") {
    return Object.entries(value).some(([k, v]) => k === "include" || hasForbiddenSubstitution(v));
  }
  return false;
}

export function validateNetwork(network, frontMan) {
  const errors = [];
  if (!network || typeof network !== "object" || Array.isArray(network)) return ["network is not an object"];
  if (hasForbiddenSubstitution(network)) errors.push("network contains an include, environment substitution, or non-web URL (published networks must be fully resolved)");
  if (!network.metadata?.description) errors.push("metadata.description is missing");
  if (!Array.isArray(network.tools) || !network.tools.length) errors.push("tools[] is missing or empty");
  const names = new Set();
  const agents = new Map();
  for (const t of network.tools || []) {
    if (!t || typeof t !== "object" || !t.name) { errors.push("an agent/tool has no name"); continue; }
    if (names.has(t.name)) errors.push(`duplicate agent name: ${t.name}`);
    names.add(t.name);
    if (t.toolbox || t.class) { errors.push(`${t.name}: coded-tool/toolbox definitions are not supported by this runtime (fail closed)`); continue; }
    agents.set(t.name, t);
    if (!t.instructions) errors.push(`${t.name}: LLM agent without instructions`);
    if (!t.function?.description) errors.push(`${t.name}: missing function.description`);
    const params = t.function?.parameters;
    if (params !== undefined && (typeof params !== "object" || params.type !== "object")) {
      errors.push(`${t.name}: function.parameters must be a JSON Schema object`);
    }
    if (t.tools !== undefined && !Array.isArray(t.tools)) errors.push(`${t.name}: tools must be an array`);
  }
  if (frontMan && !agents.has(frontMan)) errors.push(`front agent not found: ${frontMan}`);
  for (const t of agents.values()) {
    const seen = new Set();
    for (const ref of t.tools || []) {
      if (ref && typeof ref === "object") { // MCP descriptor {url, tools[]}
        if (!isSecureUrl(ref.url || "")) errors.push(`${t.name}: MCP descriptor without an HTTPS (or loopback) url`);
        continue;
      }
      if (typeof ref !== "string") { errors.push(`${t.name}: tool reference is not a string`); continue; }
      if (seen.has(ref)) errors.push(`${t.name}: duplicate tool reference ${ref}`);
      seen.add(ref);
      if (/^https?:\/\//.test(ref)) {
        if (!isSecureUrl(ref)) errors.push(`${t.name}: peer reference must be HTTPS (loopback HTTP only for local development): ${ref}`);
        continue;
      }
      if (ref.startsWith("website_")) continue; // registered site action, resolved by the hosting page
      if (!agents.has(ref)) errors.push(`${t.name} references unknown tool: ${ref}`);
    }
  }
  // Composition cycles among internal agents stop before any model call.
  const visiting = new Set(), done = new Set();
  const visit = (name, path) => {
    if (done.has(name)) return;
    if (visiting.has(name)) { errors.push(`agent composition cycle: ${[...path, name].join(" -> ")}`); return; }
    visiting.add(name);
    for (const ref of agents.get(name)?.tools || []) {
      if (typeof ref === "string" && agents.has(ref)) visit(ref, [...path, name]);
    }
    visiting.delete(name); done.add(name);
  };
  for (const name of agents.keys()) visit(name, []);
  return errors;
}

export function validateManifest(manifest) {
  const errors = [];
  if (!manifest || typeof manifest !== "object" || Array.isArray(manifest)) return ["manifest is not an object"];
  if (hasForbiddenSubstitution(manifest)) errors.push("manifest contains an include, substitution, or non-web URL");
  if (!Array.isArray(manifest.networks) || !manifest.networks.length) errors.push("networks[] is missing or empty");
  const seen = new Set();
  for (const n of manifest.networks || []) {
    if (!n?.name) { errors.push("a network has no name"); continue; }
    if (seen.has(n.name)) errors.push(`duplicate network name: ${n.name}`);
    seen.add(n.name);
    if (!n.front_man) errors.push(`${n.name}: missing front_man`);
    if (!n.hocon) errors.push(`${n.name}: missing hocon (network definition location)`);
    else if (/^[a-z][a-z0-9+.-]*:/i.test(n.hocon) && !isSecureUrl(n.hocon)) errors.push(`${n.name}: hocon must be a relative path or HTTPS URL`);
  }
  const router = manifest.llm_router;
  if (!router || typeof router !== "object") errors.push("llm_router metadata is missing");
  else if (router.base_url && !isSecureUrl(router.base_url)) errors.push("llm_router.base_url must be HTTPS (loopback HTTP only for local development)");
  if (manifest.peer_policy === undefined) errors.push("peer_policy metadata is missing");
  if (manifest.allowed_peers !== undefined && !Array.isArray(manifest.allowed_peers)) errors.push("allowed_peers must be an array of origins");
  for (const origin of manifest.allowed_peers || []) {
    if (!isSecureUrl(origin)) errors.push(`allowed_peers entry is not an HTTPS (or loopback) origin: ${origin}`);
  }
  return errors;
}

export function validateLinks(links) {
  const errors = [];
  if (!links || typeof links !== "object" || Array.isArray(links)) return ["links.json is not an object"];
  if (links.version !== 1) errors.push("links.json version must be 1");
  if (!links.networks || typeof links.networks !== "object" || Array.isArray(links.networks)) errors.push("links.json networks must be an object");
  for (const [network, bindings] of Object.entries(links.networks || {})) {
    if (!bindings || typeof bindings !== "object" || Array.isArray(bindings)) { errors.push(`links.json networks.${network} must be an object`); continue; }
    for (const [symbol, url] of Object.entries(bindings)) {
      if (!isSecureUrl(url)) errors.push(`links.json binding ${network}.${symbol} is not an HTTPS (or loopback) peer-network URL`);
    }
  }
  return errors;
}

// Minimal JSON Schema check for action/delegation arguments: required
// fields, primitive types, enums, nested objects/arrays. Fail closed.
export function validateArgs(schema, args, path = "arguments") {
  const errors = [];
  if (!schema || typeof schema !== "object") return errors;
  if (schema.enum && !schema.enum.includes(args)) errors.push(`${path} must be one of ${schema.enum.join(", ")}`);
  const type = schema.type;
  if (type === "object") {
    if (!args || typeof args !== "object" || Array.isArray(args)) return [`${path} must be an object`];
    for (const key of schema.required || []) {
      if (args[key] === undefined) errors.push(`${path}.${key} is required`);
    }
    for (const [key, sub] of Object.entries(schema.properties || {})) {
      if (args[key] !== undefined) errors.push(...validateArgs(sub, args[key], `${path}.${key}`));
    }
  } else if (type === "array") {
    if (!Array.isArray(args)) errors.push(`${path} must be an array`);
    else if (schema.items) args.forEach((item, i) => errors.push(...validateArgs(schema.items, item, `${path}[${i}]`)));
  } else if (type === "string" && typeof args !== "string") errors.push(`${path} must be a string`);
  else if (type === "integer" && !Number.isInteger(args)) errors.push(`${path} must be an integer`);
  else if (type === "number" && typeof args !== "number") errors.push(`${path} must be a number`);
  else if (type === "boolean" && typeof args !== "boolean") errors.push(`${path} must be a boolean`);
  return errors;
}

async function fetchJson(url, timeoutMs = 10000, fetchImpl = fetch) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    // Public artifacts only: no credentials, and never the visitor's key.
    const res = await fetchImpl(url, { signal: ctl.signal, credentials: "omit" });
    if (!res.ok) throw new Error(`HTTP ${res.status} fetching ${url}`);
    return await res.json();
  } finally { clearTimeout(timer); }
}

// Load a peer network by URL convention: <base>/<network-name>, manifest at
// <base>/agent-manifest.json. Caller must obtain consent BEFORE calling this.
export async function loadPeerNetwork(peerUrl, fetchImpl = fetch) {
  const u = new URL(peerUrl);
  if (!isSecureUrl(peerUrl)) {
    throw new Error("Peer networks must be HTTPS without embedded credentials (loopback HTTP allowed for local development).");
  }
  const parts = u.pathname.split("/").filter(Boolean).map(decodeURIComponent);
  const networkName = parts.pop();
  if (!networkName) throw new Error("Peer URL must end with the network name.");
  const base = `${u.origin}/${parts.map(encodeURIComponent).join("/")}${parts.length ? "/" : ""}`;
  const manifest = await fetchJson(new URL("agent-manifest.json", base).href, 10000, fetchImpl);
  const mErr = validateManifest(manifest);
  if (mErr.length) throw new Error(`Invalid peer manifest: ${mErr.join("; ")}`);
  const entry = manifest.networks.find((n) => n.name === networkName);
  if (!entry) throw new Error(`Peer manifest has no network named "${networkName}" (fail closed, no substitution).`);
  const network = await fetchJson(new URL(entry.hocon, base).href, 10000, fetchImpl);
  const nErr = validateNetwork(network, entry.front_man);
  if (nErr.length) throw new Error(`Invalid peer network: ${nErr.join("; ")}`);
  return { manifest, entry, network, origin: u.origin };
}

export class AgentRuntime {
  constructor({ network, frontMan, actions = {}, confirmWrite, onTrace, fetchImpl, maxTotalCalls = 24, timeoutMs = 180000 } = {}) {
    const errors = validateNetwork(network, frontMan);
    if (errors.length) throw new Error(`Invalid network: ${errors.join("; ")}`);
    this.network = network;
    this.frontMan = frontMan;
    this.agents = new Map(network.tools.map((t) => [t.name, t]));
    this.actions = actions; // name -> {description, parameters, effect, handler}
    this.confirmWrite = confirmWrite || (async () => false);
    this.onTrace = onTrace || (() => {});
    this.fetchImpl = fetchImpl || fetch;
    this.maxSteps = Math.min(network.max_steps || 8, 12);
    this.maxTotalCalls = maxTotalCalls;
    this.timeoutMs = timeoutMs;
    this.callsUsed = 0;
    this.deadline = null;
  }

  toolSchemas(agent) {
    const schemas = [];
    for (const ref of agent.tools || []) {
      if (typeof ref !== "string") continue; // MCP descriptors need user approval + transport; not offered silently
      if (this.agents.has(ref) && ref !== agent.name) {
        schemas.push({ type: "function", function: { name: `delegate_${ref}`, description: this.agents.get(ref).function.description, parameters: this.agents.get(ref).function.parameters || { type: "object", properties: { request: { type: "string" } }, required: ["request"] } } });
      } else if (ref.startsWith("website_")) {
        const a = this.actions[ref.slice("website_".length)];
        if (a) schemas.push({ type: "function", function: { name: ref, description: a.description, parameters: a.parameters } });
      }
    }
    return schemas;
  }

  async callModel(router, messages, tools) {
    if (this.callsUsed >= this.maxTotalCalls) throw new Error(`Execution budget reached (${this.maxTotalCalls} model calls). Stopping with a visible error instead of looping.`);
    if (this.deadline && Date.now() > this.deadline) throw new Error("Execution time budget reached. Stopping with a visible error instead of looping.");
    this.callsUsed += 1;
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), 60000);
    try {
      const res = await this.fetchImpl(`${router.baseUrl.replace(/\/$/, "")}/chat/completions`, {
        method: "POST",
        signal: ctl.signal,
        credentials: "omit",
        headers: { "Content-Type": "application/json", ...(router.apiKey ? { Authorization: `Bearer ${router.apiKey}` } : {}) },
        body: JSON.stringify({ model: router.model, messages, ...(tools.length ? { tools, tool_choice: "auto" } : {}) }),
      });
      if (!res.ok) throw new Error(`Router returned HTTP ${res.status}. Check the base URL, model and key.`);
      const data = await res.json();
      const msg = data.choices?.[0]?.message;
      if (!msg) throw new Error("Router returned no message.");
      return msg;
    } finally { clearTimeout(timer); }
  }

  async runAgent(agentName, request, router, depth = 0) {
    if (depth > 2) return "Delegation depth limit reached; answering with what is known.";
    const agent = this.agents.get(agentName);
    if (!agent) throw new Error(`Unknown agent: ${agentName}`);
    const declared = new Set((agent.tools || []).filter((r) => typeof r === "string"));
    this.onTrace({ kind: "agent", name: agentName });
    const messages = [
      { role: "system", content: agent.instructions },
      { role: "user", content: request },
    ];
    const tools = this.toolSchemas(agent);
    for (let step = 0; step < this.maxSteps; step++) {
      const msg = await this.callModel(router, messages, tools);
      if (!msg.tool_calls?.length) return msg.content || "";
      messages.push(msg);
      for (const call of msg.tool_calls) {
        const name = call.function?.name || "";
        let args = null, parseError = null;
        try { args = JSON.parse(call.function?.arguments || "{}"); } catch { parseError = "Tool arguments were not valid JSON; nothing was executed."; }
        let result;
        try {
          if (parseError) throw new Error(parseError);
          if (name.startsWith("delegate_")) {
            const target = name.slice("delegate_".length);
            if (!declared.has(target) || !this.agents.has(target)) throw new Error(`Tool not in this agent's declared list: ${name}`);
            const argErrors = validateArgs(this.agents.get(target).function.parameters, args);
            if (argErrors.length) throw new Error(`Invalid delegation arguments: ${argErrors.join("; ")}`);
            result = await this.runAgent(target, args.request || request, router, depth + 1);
          } else if (name.startsWith("website_")) {
            if (!declared.has(name)) throw new Error(`Tool not in this agent's declared list: ${name}`);
            const action = this.actions[name.slice("website_".length)];
            if (!action) throw new Error(`Unregistered site action: ${name}`);
            const argErrors = validateArgs(action.parameters, args);
            if (argErrors.length) throw new Error(`Invalid site-action arguments: ${argErrors.join("; ")}`);
            this.onTrace({ kind: "action", name, effect: action.effect });
            if (action.effect !== "read") {
              const ok = await this.confirmWrite({ name, args, effect: action.effect, destination: "this page (same origin)" });
              if (!ok) { result = { status: "cancelled", reason: "Visitor declined the write. Nothing changed." }; }
            }
            if (result === undefined) result = { status: "succeeded", result: await action.handler(args) };
          } else {
            throw new Error(`Tool not in this agent's declared list: ${name}`);
          }
        } catch (e) {
          result = { status: "error", reason: String(e.message || e) };
        }
        messages.push({ role: "tool", tool_call_id: call.id, content: typeof result === "string" ? result : JSON.stringify(result) });
      }
    }
    return "Step limit reached. Here is the plan so far; ask a narrower follow-up to continue.";
  }

  async run(request, router) {
    if (!router?.baseUrl || !router?.model) throw new Error("No router configured. Add a provider base URL and model, or use offline triage.");
    if (!isSecureUrl(router.baseUrl)) throw new Error("Router base URL must be HTTPS (loopback HTTP only for local development). Your key was not sent anywhere.");
    this.callsUsed = 0;
    this.deadline = Date.now() + this.timeoutMs;
    this.onTrace({ kind: "router", name: new URL(router.baseUrl).origin });
    return this.runAgent(this.frontMan, request, router, 0);
  }
}
