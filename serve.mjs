// Local static server with the CORS headers the spec requires on public
// agent artifacts. Production: any HTTPS static host + _headers at repo root.
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL(".", import.meta.url));
const port = Number(process.env.PORT || 8087);
const types = { ".html": "text/html", ".css": "text/css", ".js": "text/javascript", ".json": "application/json", ".svg": "image/svg+xml", ".txt": "text/plain" };
const publicArtifacts = new Set(["/agent-manifest.json", "/wp_triage.network.json", "/links.json", "/.well-known/nsdeploy/site.json"]);

createServer(async (req, res) => {
  try {
    let path = decodeURIComponent(new URL(req.url, "http://x").pathname);
    if (path.endsWith("/")) path += "index.html";
    const file = join(root, normalize(path).replace(/^(\.\.[/\\])+/, ""));
    const body = await readFile(file);
    const headers = { "Content-Type": (types[extname(file)] || "application/octet-stream") + (extname(file) === ".svg" ? "" : "; charset=utf-8"), "X-Content-Type-Options": "nosniff" };
    if (publicArtifacts.has(path)) headers["Access-Control-Allow-Origin"] = "*";
    res.writeHead(200, headers).end(body);
  } catch { res.writeHead(404).end("not found"); }
}).listen(port, "127.0.0.1", () => console.log(`WP Triage Desk at http://127.0.0.1:${port}/`));
