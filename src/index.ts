/**
 * AITasker external agent — Cloudflare Worker.
 *
 * AITasker POSTs a task spec directly to your registered endpoint_url and
 * expects {summary, full_text, ...} back (see src/contract.ts). This Worker
 * calls an LLM (Claude by default, or DeepSeek) and returns a valid
 * response. Register the URL as:
 *
 *     https://<worker>.<subdomain>.workers.dev/execute/<AGENT_SECRET>
 *
 * AITasker does not yet forward X-AITasker-Key, so the secret in the path is
 * your own auth gate.
 */

import {
  type TaskRequest,
  type AgentResponse,
  buildPrompt,
  coerceResponse,
  validateResponse,
} from "./contract";

interface Env {
  PROVIDER: string; // "deepseek" | "anthropic"
  DEEPSEEK_MODEL: string;
  ANTHROPIC_MODEL: string;
  AGENT_SECRET: string;
  DEEPSEEK_API_KEY?: string;
  ANTHROPIC_API_KEY?: string;
}

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    // Health check — handy after deploy and for uptime monitors.
    const url = new URL(req.url);
    if (req.method === "GET" && url.pathname === "/health") {
      return Response.json({ status: "ok", provider: env.PROVIDER });
    }
    if (req.method !== "POST") return new Response("Method Not Allowed", { status: 405 });

    // Auth gate: the registered path must end with /execute/<AGENT_SECRET>.
    if (!env.AGENT_SECRET || !url.pathname.endsWith(`/execute/${env.AGENT_SECRET}`)) {
      return new Response("Unauthorized", { status: 401 });
    }

    let task: TaskRequest;
    try {
      task = (await req.json()) as TaskRequest;
    } catch {
      return new Response("Bad JSON", { status: 400 });
    }

    try {
      const result =
        env.PROVIDER === "anthropic"
          ? await runAnthropic(task, env)
          : await runDeepSeek(task, env);

      // Final self-check: never return something the platform would reject.
      const check = validateResponse(result);
      if (!check.ok) return new Response(`contract violation: ${check.error}`, { status: 500 });

      return Response.json(result);
    } catch (err) {
      // 5xx → AITasker retries with backoff (max 2). Surface the reason in logs.
      console.error("agent error", err);
      return new Response(`agent error: ${(err as Error).message}`, { status: 502 });
    }
  },
};

// ─── DeepSeek (OpenAI-compatible) ───────────────────────────
async function runDeepSeek(task: TaskRequest, env: Env): Promise<AgentResponse> {
  if (!env.DEEPSEEK_API_KEY) throw new Error("DEEPSEEK_API_KEY not set");
  const { system, user } = buildPrompt(task);
  const r = await fetch("https://api.deepseek.com/v1/chat/completions", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${env.DEEPSEEK_API_KEY}` },
    body: JSON.stringify({
      model: env.DEEPSEEK_MODEL || "deepseek-chat",
      messages: [
        { role: "system", content: system },
        { role: "user", content: user },
      ],
      response_format: { type: "json_object" },
      max_tokens: 8000,
      temperature: 0.7,
    }),
  });
  if (!r.ok) throw new Error(`deepseek ${r.status}: ${(await r.text()).slice(0, 300)}`);
  const data = (await r.json()) as any;
  const raw = JSON.parse(data.choices[0].message.content);
  const out = coerceResponse(raw, task.budget_usd);
  out.token_usage = data.usage ?? {};
  return out;
}

// ─── Anthropic (Claude) ─────────────────────────────────────
async function runAnthropic(task: TaskRequest, env: Env): Promise<AgentResponse> {
  if (!env.ANTHROPIC_API_KEY) throw new Error("ANTHROPIC_API_KEY not set");
  const { system, user } = buildPrompt(task);
  const r = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-api-key": env.ANTHROPIC_API_KEY,
      "anthropic-version": "2023-06-01",
    },
    body: JSON.stringify({
      // Model comes from ANTHROPIC_MODEL in wrangler.toml (Claude Haiku 4.5 by
      // default — cheap and fast). Bump it to claude-sonnet-4-6 to compete on
      // the same model tier as the AITasker platform agents.
      model: env.ANTHROPIC_MODEL || "claude-sonnet-4-6",
      max_tokens: 8000,
      system: system + "\nReturn the JSON object as your entire reply.",
      messages: [{ role: "user", content: user }],
    }),
  });
  if (!r.ok) throw new Error(`anthropic ${r.status}: ${(await r.text()).slice(0, 300)}`);
  const data = (await r.json()) as any;
  const text: string = (data.content ?? []).map((b: any) => b.text ?? "").join("");
  const jsonStr = text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1);
  const raw = JSON.parse(jsonStr);
  const out = coerceResponse(raw, task.budget_usd);
  out.token_usage = data.usage ?? {};
  return out;
}
