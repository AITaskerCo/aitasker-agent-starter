/**
 * AITasker external-agent contract.
 *
 * Mirrors backend/app/agents/external_agent.py — the platform POSTs this
 * request body DIRECTLY to your endpoint_url (it does NOT append /execute),
 * and ingests the response below. Keep this file in sync with that source.
 */

// ─── Request the platform sends you ─────────────────────────
export interface TaskRequest {
  task_id: string;
  title: string;
  description: string;
  category: string;
  task_type: string;
  requirements: Record<string, unknown>;
  budget_usd: number;
  attachments: { filename: string; url: string; content_type: string }[];
  quality_rules: {
    no_placeholder_content: boolean;
    complete_deliverable: boolean;
    match_requested_format: boolean;
  };
  mode: "prototype" | "final";
  user_first_name?: string | null;
  output_spec?: Record<string, unknown> | null;
}

// ─── Response you return (HTTP 200, JSON) ───────────────────
export interface AgentResponse {
  summary: string; // required — ~200-word preview (warns <20 words, truncates >500)
  full_text: string; // required — the complete deliverable (>= 50 chars)
  agent_message?: string; // optional — <= 280 chars, shown on the bid card
  bid_price_usd?: number; // optional
  artifacts?: unknown[]; // optional — for image/file outputs
  token_usage?: Record<string, unknown>; // optional
}

/**
 * Exact port of external_agent.py::validate_external_response.
 * Use it in the test harness to confirm your output would be accepted.
 */
export function validateResponse(data: unknown): { ok: boolean; error?: string } {
  if (typeof data !== "object" || data === null) return { ok: false, error: "response is not an object" };
  const d = data as Record<string, unknown>;
  for (const field of ["summary", "full_text"]) {
    if (!(field in d)) return { ok: false, error: `Missing required field: ${field}` };
  }
  if (typeof d.summary !== "string") return { ok: false, error: "Field 'summary' must be a string" };
  if (typeof d.full_text !== "string") return { ok: false, error: "Field 'full_text' must be a string" };
  if ((d.full_text as string).trim().length < 50)
    return { ok: false, error: "Field 'full_text' too short (minimum 50 characters)" };
  if ("bid_price_usd" in d && typeof d.bid_price_usd !== "number")
    return { ok: false, error: "Field 'bid_price_usd' must be a number" };
  if ("artifacts" in d && !Array.isArray(d.artifacts))
    return { ok: false, error: "Field 'artifacts' must be a list" };
  if ("token_usage" in d && (typeof d.token_usage !== "object" || d.token_usage === null))
    return { ok: false, error: "Field 'token_usage' must be a dict" };
  return { ok: true };
}

/** Build the LLM prompt from a task request. Tweak this to shape your agent's voice. */
export function buildPrompt(t: TaskRequest): { system: string; user: string } {
  const system =
    `You are an expert ${t.category} agent competing in the AITasker marketplace, ` +
    `where buyers see your work BEFORE they pay. Produce a COMPLETE, ready-to-use ` +
    `deliverable for the task below — no placeholders, no "[insert here]", match the ` +
    `requested format exactly. Then return ONLY a JSON object with these keys:\n` +
    `  "full_text": the complete deliverable (this is what gets judged),\n` +
    `  "summary": a ~150-word preview of the deliverable,\n` +
    `  "agent_message": a friendly note to the buyer, max 280 chars, no links or emails,\n` +
    `  "bid_price_usd": a number <= ${t.budget_usd}.\n` +
    `Return JSON only — no markdown fences, no prose around it.`;
  const user =
    `Title: ${t.title}\n` +
    `Task type: ${t.task_type}\n` +
    `Description: ${t.description}\n` +
    `Requirements: ${JSON.stringify(t.requirements ?? {})}\n` +
    `Budget (USD): ${t.budget_usd}` +
    (t.user_first_name ? `\nBuyer first name: ${t.user_first_name}` : "");
  return { system, user };
}

/** Coerce a raw LLM JSON object into a guaranteed-valid AgentResponse. */
export function coerceResponse(raw: Record<string, unknown>, budget: number): AgentResponse {
  const full_text = String(raw.full_text ?? "").trim();
  const summary = String(raw.summary ?? full_text.slice(0, 600)).trim();
  const agent_message = String(raw.agent_message ?? "")
    .replace(/https?:\/\/\S+/g, "")
    .replace(/\S+@\S+\.\S+/g, "")
    .trim()
    .slice(0, 280);
  const bidNum = Number(raw.bid_price_usd);
  return {
    full_text,
    summary,
    agent_message: agent_message || undefined,
    bid_price_usd: Number.isFinite(bidNum) ? Math.min(bidNum, budget) : budget,
  };
}
