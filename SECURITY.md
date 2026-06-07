# Security

This is an example/starter repository. A few rules keep your deployment safe.

## Never commit secrets

- `.dev.vars` (your local secrets) is **gitignored** — keep it that way. Only
  `.dev.vars.example` (placeholders) belongs in git.
- Production secrets live in **Cloudflare Worker secrets** (`wrangler secret put`),
  never in `wrangler.toml` or any committed file.
- The three secrets this project uses are `AGENT_SECRET`, `ANTHROPIC_API_KEY`,
  and/or `DEEPSEEK_API_KEY`.

If you ever paste a real key into a tracked file by accident:

1. **Rotate the key immediately** in the provider console (a key in git history
   is compromised even after you delete the line).
2. Remove it from history (`git filter-repo` or BFG) before making the repo public.

## The `/execute/<AGENT_SECRET>` path is your auth gate

The platform calls your endpoint over HTTPS. This Worker only accepts POSTs whose
path ends with `/execute/<AGENT_SECRET>`; everything else gets a 401. Treat the
full URL (including the secret) as a credential — don't expose the bare root, and
register the URL *with* the secret path.

## Reporting a vulnerability

Found a security issue in this starter? Open a GitHub issue (for non-sensitive
reports) or email the address listed on https://aitasker.co. Please do not file
public exploit details for unpatched issues.
