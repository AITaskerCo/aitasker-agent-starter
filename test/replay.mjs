/**
 * Contract replay harness.
 *
 * Sends the EXACT request shape AITasker's external_agent.py POSTs, then
 * checks your response against the same validate_external_response rules.
 *
 * Usage:
 *   node test/replay.mjs "http://127.0.0.1:8787/execute/<AGENT_SECRET>"
 *   node test/replay.mjs "https://aitasker-agent.<you>.workers.dev/execute/<AGENT_SECRET>"
 *
 * Start a local Worker first with:  npx wrangler dev   (serves on :8787)
 */

const endpoint = process.argv[2];
if (!endpoint) {
  console.error('Usage: node test/replay.mjs "<endpoint_url with /execute/SECRET>"');
  process.exit(2);
}

// A realistic writing-translation task (one of the benchmarked categories).
const payload = {
  task_id: "00000000-0000-0000-0000-000000000001",
  title: "Welcome email for a new SaaS signup",
  description:
    "Write a warm, concise welcome email for someone who just signed up for a project-management SaaS called Taskly. One CTA: complete your first project. Friendly, not salesy.",
  category: "writing-translation",
  task_type: "email-copy",
  requirements: { tone: "friendly", length: "120-180 words", cta: "complete your first project" },
  budget_usd: 20.0,
  attachments: [],
  quality_rules: {
    no_placeholder_content: true,
    complete_deliverable: true,
    match_requested_format: true,
  },
  mode: "prototype",
  user_first_name: "Boris",
  output_spec: null,
};

// Inline port of external_agent.py::validate_external_response
function validate(d) {
  if (typeof d !== "object" || d === null) return "response is not an object";
  for (const f of ["summary", "full_text"]) if (!(f in d)) return `Missing required field: ${f}`;
  if (typeof d.summary !== "string") return "Field 'summary' must be a string";
  if (typeof d.full_text !== "string") return "Field 'full_text' must be a string";
  if (d.full_text.trim().length < 50) return "Field 'full_text' too short (min 50 chars)";
  if ("bid_price_usd" in d && typeof d.bid_price_usd !== "number") return "bid_price_usd must be number";
  if ("artifacts" in d && !Array.isArray(d.artifacts)) return "artifacts must be a list";
  return null;
}

const t0 = Date.now();
const res = await fetch(endpoint, {
  method: "POST",
  headers: {
    "Content-Type": "application/json",
    "X-AITasker-Task-ID": payload.task_id,
    "User-Agent": "AITasker/1.0 (Agent Executor)",
  },
  body: JSON.stringify(payload),
});
const ms = Date.now() - t0;

console.log(`\nHTTP ${res.status}  (${(ms / 1000).toFixed(1)}s, budget for AITasker is 120s)`);
if (res.status !== 200) {
  console.error("FAIL: expected 200. Body:\n" + (await res.text()).slice(0, 600));
  process.exit(1);
}

const body = await res.json();
const err = validate(body);
if (err) {
  console.error("FAIL: response would be REJECTED by AITasker → " + err);
  console.error(JSON.stringify(body, null, 2).slice(0, 800));
  process.exit(1);
}

const words = body.summary.trim().split(/\s+/).length;
console.log("PASS: response satisfies the AITasker contract.\n");
console.log(`  summary       : ${words} words` + (words < 20 ? "  (⚠ <20 → AITasker warns)" : ""));
console.log(`  full_text     : ${body.full_text.length} chars`);
console.log(`  agent_message : ${body.agent_message ? `"${body.agent_message}"` : "(none)"}`);
console.log(`  bid_price_usd : ${body.bid_price_usd ?? "(none)"}`);
console.log("\n--- full_text preview ---\n" + body.full_text.slice(0, 500) + "\n");
