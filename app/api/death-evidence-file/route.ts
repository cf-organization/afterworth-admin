import { NextRequest } from "next/server";
import { createClient } from "@/lib/supabase/server";

// Same-origin BFF for the death-evidence file a receipt is bound to (afterworth-api 0079). The pattern of
// /api/claim-evidence: the browser talks only to this origin (connect-src 'self'); this route forwards the
// signed-in admin's OWN access token to afterworth-api /api/claims/view_death_evidence, which runs the
// admin gate (admin, MFA, fresh session) inside its routine, reads the protected copy, verifies it against
// the receipt's recorded digest and only then returns bytes.
//
// It takes ONE input, a receipt id. No document id, path, bucket or digest can be supplied, so this door
// can open a submitted evidence copy and nothing else — never a Vault document. This app holds no
// service_role key.

export const dynamic = "force-dynamic";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SHA_RE = /^[0-9a-f]{64}$/;

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
  });
}

export async function POST(req: NextRequest): Promise<Response> {
  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    return json(400, { error: "invalid_request" });
  }
  const o = (raw ?? {}) as Record<string, unknown>;
  const evidenceId = typeof o.evidenceId === "string" ? o.evidenceId.trim().toLowerCase() : "";
  if (!UUID_RE.test(evidenceId)) return json(400, { error: "invalid_request" });

  const supabase = createClient();
  const {
    data: { session },
  } = await supabase.auth.getSession();
  if (!session?.access_token) return json(401, { error: "auth_required" });

  const apiBase = process.env.AFTERWORTH_API_URL;
  if (!apiBase) {
    console.error("death-evidence-file BFF: AFTERWORTH_API_URL not configured");
    return json(502, { error: "config_error" });
  }

  let upstream: Response;
  try {
    upstream = await fetch(`${apiBase.replace(/\/+$/, "")}/api/claims/view_death_evidence`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${session.access_token}` },
      body: JSON.stringify({ evidenceId }),
      cache: "no-store",
    });
  } catch {
    console.error("death-evidence-file BFF: upstream fetch failed");
    return json(502, { error: "upstream_error" });
  }

  // Refusals keep their status and their code (e.g. stale_token_reauth_required, evidence_file_mismatch),
  // so the client can refresh once or explain. The client chooses the words from its own table.
  if (!upstream.ok) {
    let code = "upstream_error";
    try {
      const b = (await upstream.json()) as { error?: unknown };
      if (typeof b?.error === "string" && /^[a-z_]{1,64}$/.test(b.error)) code = b.error;
    } catch {
      /* non-JSON body */
    }
    return json(upstream.status, { error: code });
  }

  const headers: Record<string, string> = {
    "Content-Type": upstream.headers.get("content-type") ?? "application/octet-stream",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
  };
  const len = upstream.headers.get("content-length");
  if (len) headers["Content-Length"] = len;
  const sha = upstream.headers.get("x-evidence-sha256");
  if (sha && SHA_RE.test(sha)) headers["X-Evidence-Sha256"] = sha;
  return new Response(upstream.body, { status: 200, headers });
}
