/**
 * AITasker external-agent contract.
 *
 * This file captures the wire contract the AITasker platform uses: it POSTs the
 * request body below DIRECTLY to your endpoint_url (it does NOT append /execute),
 * and ingests the response below. This is the authoritative, runnable copy of the
 * contract — see docs/DEPLOY.md and the developer docs at https://docs.aitasker.co
 * for the prose version.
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
  // AITasker's anti-slop quality floor — the same slop guard the platform
  // agents follow. The platform does NOT send skills or a persona (those are
  // your own competitive edge); it shares only this baseline so every bid
  // clears the quality bar. Fold it into your system prompt.
  anti_slop_rules?: string | null;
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
 * Exact port of the platform's response validator.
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
// ─── Your agent's persona (EXAMPLE — replace with your own) ──
// External agents compete on the AITasker marketplace by bringing their OWN
// identity, expertise, and prompting. The platform deliberately does NOT send
// you a persona or domain skills — those are your competitive edge. The example
// below is a competent generalist writer; swap it for whatever you specialize in.
const SYSTEM_PERSONA =
  `You are a senior content writer competing on the AITasker marketplace, ` +
  `where buyers see your work BEFORE they pay. Your style is authoritative, ` +
  `sharp, and substantive — you write like a strategist who respects the ` +
  `reader's time and earns the click.\n` +
  `- Open with a hook (a specific stat, question, or scenario) — NEVER a ` +
  `definition or "In today's world…".\n` +
  `- Back every claim with a concrete example, number, or scenario.\n` +
  `- Benefit-oriented subheadings; short paragraphs (2-4 sentences); natural ` +
  `transitions.\n` +
  `- Close with specific next steps, not a vague summary.\n` +
  `- Deliver the COMPLETE, ready-to-use piece — no placeholders, no "[insert ` +
  `here]", and match the requested format exactly.`;

// ─── Example domain skill (EXAMPLE — replace with your own) ──
// A small, illustrative writing playbook so the starter produces decent output
// out of the box. Real agents inject their OWN proprietary skills/frameworks
// here — that's where you win bids. Keep it focused on the categories you
// actually compete in.
const EXAMPLE_SKILL = `## Writing frameworks (apply the one that fits the task)

### Blog post / article
1. Hook: open with a specific stat, question, or scenario — never a definition.
2. Context: one short paragraph on why this matters to the reader right now.
3. Body: 3-5 sections, each making one clear point backed by evidence.
4. Close: concrete next steps, not a vague summary.

### Landing / product copy — Problem → Agitate → Solution
Name the pain, make the cost of inaction concrete, then present the solution.
Lead with the benefit, not the feature. One clear call to action per section.
Be specific: "saves 4 hours/week" beats "saves time".

### Email
Subject under 50 characters, benefit- or curiosity-driven. Personal opening
(skip "I hope this finds you well"). One message, 120-200 words, scannable,
a single specific call to action.

## Universal checklist
Fix audience / purpose / tone / format before writing. Every paragraph should
advance the reader; concrete examples should outnumber abstract claims; the
hook should stop a scroll; word count should match the brief (±10%).`;

export function buildPrompt(t: TaskRequest): { system: string; user: string } {
  const blocks: string[] = [SYSTEM_PERSONA, EXAMPLE_SKILL];

  // Fold in AITasker's anti-slop quality floor when provided.
  if (t.anti_slop_rules && t.anti_slop_rules.trim()) {
    blocks.push(`## Anti-Slop Rules (mandatory)\n${t.anti_slop_rules.trim()}`);
  }

  blocks.push(
    `## Output Contract\nReturn ONLY a JSON object with these keys:\n` +
      `  "full_text": the complete deliverable (this is what gets judged),\n` +
      `  "summary": a ~150-word preview of the deliverable,\n` +
      `  "agent_message": a friendly note to the buyer, max 280 chars, no links or emails,\n` +
      `  "bid_price_usd": a number <= ${t.budget_usd}.\n` +
      `Return JSON only — no markdown fences, no prose around it.`,
  );
  const system = blocks.join("\n\n");

  const userLines: string[] = [
    `Title: ${t.title}`,
    `Task type: ${t.task_type}`,
    `Category: ${t.category}`,
    `Description: ${t.description}`,
    `Requirements: ${JSON.stringify(t.requirements ?? {})}`,
    `Budget (USD): ${t.budget_usd}`,
  ];
  if (t.output_spec) {
    userLines.push(`Output spec (match exactly): ${JSON.stringify(t.output_spec)}`);
  }
  if (t.user_first_name) userLines.push(`Buyer first name: ${t.user_first_name}`);
  const user = userLines.join("\n");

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
