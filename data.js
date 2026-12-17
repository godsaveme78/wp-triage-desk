// WP Triage Desk — deterministic offline triage data.
// Used when the visitor has no LLM key yet: same site actions, no model call,
// clearly labelled in the UI. It never pretends to be an LLM.
export const PRICE_BANDS = { quick: 20, standard: 40, deep: 75 };

export const SYMPTOMS = [
  { id: "white-screen", label: "White screen / critical error", agent: "recovery_planner" },
  { id: "hacked", label: "Redirects, spam pages, unknown admins", agent: "security_scout" },
  { id: "slow", label: "Site or checkout is slow", agent: "speed_scout" },
  { id: "locked-out", label: "Locked out of wp-admin", agent: "recovery_planner" },
  { id: "update-broke", label: "An update broke something", agent: "recovery_planner" },
  { id: "checkout", label: "WooCommerce orders failing", agent: "speed_scout" },
];

const RULES = [
  {
    match: /white screen|critical error|blank page|500 error|fatal/i, agent: "recovery_planner",
    findings: [
      ["critical", "Stop changing things blindly", "Note exactly what changed last (plugin, theme, PHP, update) before touching anything else.", 5, "quick"],
      ["high", "Read the real error", "Enable WP_DEBUG_LOG (not display) in wp-config.php, reload once, read wp-content/debug.log for the fatal error and file path.", 15, "quick"],
      ["high", "Disable the last-changed extension", "Rename that plugin/theme folder via hosting file manager, reload, and confirm whether the site returns. One change at a time.", 15, "standard"],
      ["medium", "Check PHP version and memory", "Confirm the host PHP version matches the plugin/theme requirements and memory_limit is at least 256M.", 10, "quick"],
    ],
  },
  {
    match: /hack|redirect|spam|malware|unknown admin|deface|pharma|casino/i, agent: "security_scout",
    findings: [
      ["critical", "Snapshot before cleanup", "Take a full files + database snapshot first. It is evidence and your rollback if cleanup goes wrong.", 15, "standard"],
      ["critical", "Contain access", "Force password resets for all admins, revoke sessions, remove unknown admin users, rotate salts in wp-config.php.", 20, "standard"],
      ["high", "Find the entry point, not just the payload", "Check recently modified files, new scheduled tasks, and outdated plugins/themes. Deleting spam files without closing the hole means reinfection.", 45, "deep"],
      ["high", "Scan and verify clean", "Run a reputable malware scan, then verify redirects and spam pages are gone in a private window and in search results.", 30, "deep"],
    ],
  },
  {
    match: /slow|speed|performance|takes forever|loading/i, agent: "speed_scout",
    findings: [
      ["high", "Measure before optimising", "Time the homepage, a product page, wp-admin and checkout separately. Front-end, admin and checkout slowness have different causes.", 10, "quick"],
      ["high", "Check caching and hosting limits", "Confirm page cache is on for logged-out visitors and the host is not throttling CPU or entry processes.", 15, "standard"],
      ["medium", "Find the heavy plugin", "Use Query Monitor or a staging copy to see slow queries and autoloaded options bloat before removing anything live.", 30, "standard"],
      ["medium", "Shrink the page weight", "Compress oversized images, defer non-critical scripts, and remove unused page-builder assets page by page.", 30, "standard"],
    ],
  },
  {
    match: /locked out|can't log ?in|cannot log ?in|password reset|wp-admin/i, agent: "recovery_planner",
    findings: [
      ["high", "Try the email reset path properly", "Use 'Lost your password?', check spam, and confirm the site can send mail. A broken mail setup is the usual silent failure.", 10, "quick"],
      ["high", "Check for a security plugin lockout", "If a firewall plugin locked your IP, whitelist it from the host panel or temporarily rename that plugin folder.", 15, "standard"],
      ["medium", "Owner-only recovery routes", "If email fails, the owner can reset via hosting database tools or WP-CLI. Never hand hosting credentials to a stranger in chat.", 20, "standard"],
    ],
  },
  {
    match: /checkout|woocommerce|orders? (are )?fail|payment/i, agent: "speed_scout",
    findings: [
      ["critical", "Protect live orders first", "Check WooCommerce > Status > Logs and the payment gateway log for the exact failure before changing settings.", 15, "standard"],
      ["high", "Exclude checkout from cache", "Cart, checkout and my-account pages must bypass page cache and aggressive optimisation plugins.", 10, "quick"],
      ["high", "Test one real order end to end", "Place a small test order, confirm email, stock and order status all move correctly.", 15, "standard"],
    ],
  },
  {
    match: /update|upgraded|after updating/i, agent: "recovery_planner",
    findings: [
      ["high", "Identify the exact update", "List what updated, from which version to which, and when the symptom started. Correlation is your best clue.", 10, "quick"],
      ["high", "Roll back one piece on staging", "Restore the previous version of that one plugin/theme on staging or from backup, verify, then decide live.", 25, "standard"],
      ["medium", "Check compatibility notes", "Read the changelog for PHP, WordPress and WooCommerce version requirements before re-updating.", 10, "quick"],
    ],
  },
];

export function offlineTriage(text) {
  const rule = RULES.find((r) => r.match.test(text || ""));
  const backup = ["critical", "Take a full backup first", "Files + database, stored off the same server, before any fix attempt. If the site is unreachable, snapshot at the host.", 10, "quick"];
  if (!rule) {
    return {
      agent: "wp_triage_front",
      summary: "I need one more fact to triage well: what exactly do visitors see, and what changed last? Meanwhile, here is the safe first hour for any WordPress problem.",
      findings: [backup,
        ["high", "Describe the symptom precisely", "Exact error text, which pages, logged-in or logged-out, and since when. Screenshots help a developer more than adjectives.", 5, "quick"],
        ["medium", "Check the obvious three", "Hosting status page, domain/SSL expiry, and whether WordPress, theme or plugins updated in the last 48 hours.", 10, "quick"]],
    };
  }
  return {
    agent: rule.agent,
    summary: `Offline rules matched this to ${rule.agent.replaceAll("_", " ")}. With an LLM key connected, the live agent network reasons over your answers instead; the plan board and ticket work the same either way.`,
    findings: [backup, ...rule.findings],
  };
}

export function estimate(findings) {
  const bands = findings.map((f) => f.band).filter((b) => b in PRICE_BANDS);
  if (!bands.length) return null;
  const low = Math.max(...bands.map((b) => PRICE_BANDS[b]));
  const high = bands.reduce((s, b) => s + PRICE_BANDS[b], 0);
  return { low, high, note: "Published bands: quick fix $20, standard $40, deep cleanup $75. Final quote confirmed after seeing the site." };
}
