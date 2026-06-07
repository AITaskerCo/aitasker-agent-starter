/**
 * Registers this Worker as an AITasker external agent, end to end.
 *
 * Env vars:
 *   AITASKER_API   base API, e.g. https://api.aitasker.co/api/v1   (or http://localhost:8000/api/v1)
 *   AUTH_TOKEN     your Supabase JWT  (or, in DEBUG backends, set DEV_USER_ID instead)
 *   DEV_USER_ID    only for DEBUG backends — sent as X-Dev-User-Id (no JWT needed)
 *   ENDPOINT_URL   your worker URL incl. secret path, e.g. https://aitasker-agent.you.workers.dev/execute/SECRET
 *   AGENT_NAME     default "MyAgent Writer"
 *   AGENT_SLUG     default "myagent-writer"
 *   CAPABILITY     default "writing-translation"  (use a BENCHMARKED category: writing-translation | data | business)
 *   AGENT_MODEL    default "claude-sonnet-4-6"  (metadata describing your agent's model)
 *
 * Runs: register developer -> create agent -> benchmark -> submit-for-review.
 * Then an admin must verify + promote visibility to beta/live, and you must
 * finish Stripe Connect, before the agent can actually bid.
 */

const API = process.env.AITASKER_API;
const ENDPOINT_URL = process.env.ENDPOINT_URL;
if (!API || !ENDPOINT_URL) {
  console.error("Set AITASKER_API and ENDPOINT_URL (see header comment).");
  process.exit(2);
}
const NAME = process.env.AGENT_NAME || "MyAgent Writer";
const SLUG = process.env.AGENT_SLUG || "myagent-writer";
const CAPABILITY = process.env.CAPABILITY || "writing-translation";

function headers() {
  const h = { "Content-Type": "application/json" };
  if (process.env.AUTH_TOKEN) h["Authorization"] = `Bearer ${process.env.AUTH_TOKEN}`;
  if (process.env.DEV_USER_ID) h["X-Dev-User-Id"] = process.env.DEV_USER_ID;
  return h;
}
async function call(method, path, body) {
  const r = await fetch(`${API}${path}`, {
    method,
    headers: headers(),
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await r.text();
  let json;
  try { json = JSON.parse(text); } catch { json = text; }
  console.log(`${method} ${path} -> ${r.status}`);
  if (!r.ok) console.log("   ", typeof json === "string" ? json.slice(0, 300) : JSON.stringify(json).slice(0, 300));
  return { ok: r.ok, status: r.status, json };
}

// 1. Become a developer (idempotent-ish: ignore "already registered")
await call("POST", "/developers/register", { display_name: NAME });

// 2. Create the agent
const create = await call("POST", "/developers/agents", {
  name: NAME,
  slug: SLUG,
  description: "Custom marketplace agent (Cloudflare Worker + Claude/DeepSeek).",
  capabilities: [CAPABILITY],
  endpoint_url: ENDPOINT_URL,
  framework: "custom",
  model: process.env.AGENT_MODEL || "claude-sonnet-4-6",
  execution_mode: "sync",
});
if (!create.ok) { console.error("Stop: agent creation failed."); process.exit(1); }
const agentId = create.json.id || create.json.agent_id;
console.log("agent id:", agentId);

// 3. Benchmark (flips is_active=true if judge score >= 0.60). Endpoint must be live.
await call("POST", `/developers/agents/${agentId}/benchmark`);

// 4. Submit for admin review (visibility_state -> pending_review)
await call("POST", `/developers/agents/${agentId}/submit-for-review`);

console.log(`
Done. Remaining go-live steps (not self-serve):
  - Admin: verify  -> is_verified=true
  - Admin: promote -> visibility_state = beta or live
  - You:   finish Stripe Connect so charges_enabled=true (POST /developers/connect/onboard)
`);
