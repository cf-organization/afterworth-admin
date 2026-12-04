"use client";
/**
 * The submitted file behind ONE death-evidence receipt (afterworth-api 0079).
 *
 * ★ A REVIEW APPLIES TO THE BYTES THAT WERE SUBMITTED. Each receipt is bound to one file revision and
 * to a protected copy of the bytes the API read when it was submitted. The owner can replace the Vault
 * file afterwards; that changes nothing here. The console opens THE COPY, by receipt id, never the
 * Vault document — so opening grants this reviewer no Vault access at all.
 *
 * ★ OPENING IS NOT A DECISION. A verified open is recorded by the server as its own audited event
 * (`death_case.evidence_file_opened`). Accepting is still the operator's explicit act, through
 * `admin_review_death_evidence`, which refuses an accept unless THIS reviewer has opened the file and
 * the latest check of it verified. This module only mirrors that rule so the button can say why it
 * is unavailable; the server enforces it.
 *
 * ★ NO DIGEST, PATH OR OBJECT NAME IS TRUSTED FROM HERE. The facts below are display-only.
 */

import { rpc } from "@/lib/rpc";
import { createClient } from "@/lib/supabase/client";

export type FileCheckOutcome = "verified" | "mismatch" | "missing";

/** One element of `admin_death_evidence_files(p_case)`. */
export interface EvidenceFileFacts {
  evidence_id: string;
  /** False for a receipt written before 0079: which bytes were sent is not known. */
  bound: boolean;
  file_version: number | null;
  size_bytes: number | null;
  mime_type: string | null;
  sha256: string | null;
  /** The most recent completed check of the stored copy, by any reviewer. */
  last_check: { outcome: FileCheckOutcome; at: string } | null;
  /**
   * Whether THIS signed-in reviewer has a verified open completed AFTER the latest failed check by anyone
   * (afterworth-api 0079 `death_evidence_verified_by`). Another reviewer's open never counts; nor does an
   * open of mine from before a mismatch or missing result, even if a later check verified again.
   */
  opened_verified_by_me: boolean;
}

/** Per-receipt facts, or `unavailable` when they could not be read (an older API, or a failure). */
export type EvidenceFilesState =
  | { kind: "loading" }
  | { kind: "ready"; byId: ReadonlyMap<string, EvidenceFileFacts> }
  | { kind: "unavailable" };

export async function getEvidenceFiles(caseId: string): Promise<EvidenceFileFacts[]> {
  const data = await rpc<EvidenceFileFacts[] | null>("admin_death_evidence_files", { p_case: caseId });
  return Array.isArray(data) ? data : [];
}

/** The server's own explanations, by refusal code. Shown verbatim when the server sends one. */
export const FILE_REFUSAL_COPY = {
  evidence_file_unbound:
    "This item was sent before files were kept with each submission. Which file was sent is not known, so it cannot be opened or accepted.",
  evidence_file_missing: "The submitted file could not be retrieved. It cannot be accepted.",
  evidence_file_mismatch: "The stored file does not match the file that was submitted. It cannot be accepted.",
  evidence_open_expired: "The file check took too long and was not recorded. Try opening it again.",
} as const;
type RefusalCode = keyof typeof FILE_REFUSAL_COPY;
const isRefusalCode = (c: string): c is RefusalCode => Object.prototype.hasOwnProperty.call(FILE_REFUSAL_COPY, c);

export type AcceptGate = { allowed: true } | { allowed: false; reason: string };

/**
 * Whether "Record as accepted" is offered for this receipt, and if not, why. A mirror of the server's
 * rule, failing CLOSED: facts that could not be read never enable an accept. Rejecting is never gated.
 */
export function acceptGate(state: EvidenceFilesState, evidenceId: string): AcceptGate {
  if (state.kind === "loading") return { allowed: false, reason: "Checking the submitted file…" };
  if (state.kind === "unavailable") {
    return {
      allowed: false,
      reason: "The submitted file’s details could not be read, so this item cannot be accepted here. It can still be rejected.",
    };
  }
  const f = state.byId.get(evidenceId);
  if (f == null) {
    return { allowed: false, reason: "No submitted file is recorded for this item, so it cannot be accepted. It can still be rejected." };
  }
  if (!f.bound) return { allowed: false, reason: FILE_REFUSAL_COPY.evidence_file_unbound };
  if (f.last_check?.outcome === "mismatch") return { allowed: false, reason: FILE_REFUSAL_COPY.evidence_file_mismatch };
  if (f.last_check?.outcome === "missing") return { allowed: false, reason: FILE_REFUSAL_COPY.evidence_file_missing };
  if (!f.opened_verified_by_me) {
    return f.last_check?.outcome === "verified"
      ? { allowed: false, reason: "Open the file yourself before accepting it. Only your own successful check, made after any failed one, counts." }
      : { allowed: false, reason: "Open the submitted file before accepting it." };
  }
  return { allowed: true };
}

export type OpenResult =
  | { ok: true; blob: Blob; sha256: string | null }
  | { ok: false; code: string; reason: string };

async function post(evidenceId: string): Promise<Response> {
  return fetch("/api/death-evidence-file", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ evidenceId }),
    cache: "no-store",
  });
}

function genericReason(code: string): string {
  switch (code) {
    case "mfa_required":
      return "Two-factor authentication is required to open submitted files.";
    case "admin_required":
    case "forbidden":
      return "This account is not authorized to open submitted files.";
    case "stale_token_reauth_required":
    case "auth_required":
      return "Your session has expired. Sign in again.";
    case "evidence_not_found":
      return "This item no longer exists.";
    default:
      return "The submitted file could not be opened.";
  }
}

/**
 * Opens the exact bytes bound to one receipt, through the same-origin BFF. The bytes arrive ONLY when
 * the API verified them against the receipt's recorded digest; every other answer is a refusal with
 * its reason. A stale token is refreshed once, as `lib/rpc.ts` does.
 */
export async function openEvidenceFile(evidenceId: string): Promise<OpenResult> {
  let res: Response;
  try {
    res = await post(evidenceId);
    if (res.status === 403) {
      const b = (await res.clone().json().catch(() => ({}))) as { error?: unknown };
      if (b?.error === "stale_token_reauth_required") {
        const { error } = await createClient().auth.refreshSession();
        if (!error) res = await post(evidenceId);
      }
    }
  } catch {
    return { ok: false, code: "network", reason: "The submitted file could not be opened. Check the connection and try again." };
  }
  if (res.ok) return { ok: true, blob: await res.blob(), sha256: res.headers.get("x-evidence-sha256") };
  let code = "upstream_error";
  try {
    const b = (await res.json()) as { error?: unknown };
    if (typeof b?.error === "string") code = b.error;
  } catch {
    /* non-JSON body */
  }
  // The reason shown is chosen HERE from a fixed table — never text relayed from upstream.
  return { ok: false, code, reason: isRefusalCode(code) ? FILE_REFUSAL_COPY[code] : genericReason(code) };
}
