"use client";
/**
 * ONE death-evidence receipt: the file that was submitted with it, and the operator's decision about it.
 *
 * ★ TWO ACTS, KEPT APART. "Open submitted file" fetches the exact bytes bound to this receipt — the
 * server records that it was opened and whether the bytes verified, and nothing else. "Record as
 * accepted" / "Record as rejected" is the decision, and it is a separate, explicit press. Opening never
 * reviews anything, and the screen says so.
 *
 * ★ ACCEPT IS OFFERED ONLY FOR A FILE THIS REVIEWER OPENED AND THE SERVER VERIFIED. When that is not
 * so, the button is disabled and the reason is shown beside it, in words, never as a silent grey. The
 * server enforces the same rule (`evidence_file_not_verified`); this only explains it. Rejecting is
 * always available.
 */

import { useEffect, useRef, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  acceptGate,
  openEvidenceFile,
  type EvidenceFilesState,
} from "@/lib/cases/evidenceFiles";
import type { CaseFileEvidence } from "@/lib/cases/types";

function fmt(iso: string | null | undefined): string {
  if (!iso) return "—";
  return new Date(iso).toISOString().replace("T", " ").slice(0, 16) + " UTC";
}

function size(n: number | null): string {
  if (n == null) return "unknown size";
  if (n < 1024) return `${n} bytes`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

export function EvidenceFileReview({
  evidence: e,
  files,
  busy,
  onReview,
  onOpened,
}: {
  evidence: CaseFileEvidence;
  files: EvidenceFilesState;
  busy: boolean;
  onReview: (outcome: "reviewed_accepted" | "reviewed_rejected") => void;
  /** Called after a verified open, so the facts (and with them the accept gate) are read again. */
  onOpened: () => void;
}) {
  const [blobUrl, setBlobUrl] = useState<string | null>(null);
  const [opening, setOpening] = useState(false);
  const [openError, setOpenError] = useState<string | null>(null);
  const urlRef = useRef<string | null>(null);

  useEffect(() => () => {
    if (urlRef.current) URL.revokeObjectURL(urlRef.current);
  }, []);

  const facts = files.kind === "ready" ? files.byId.get(e.evidence_id) ?? null : null;
  const gate = acceptGate(files, e.evidence_id);
  const canOpen = facts != null && facts.bound;
  const reasonId = `accept-reason-${e.evidence_id}`;

  async function open() {
    setOpening(true);
    setOpenError(null);
    const r = await openEvidenceFile(e.evidence_id);
    setOpening(false);
    if (!r.ok) {
      setOpenError(r.reason);
      if (urlRef.current) URL.revokeObjectURL(urlRef.current);
      urlRef.current = null;
      setBlobUrl(null);
      onOpened(); // a failed check is recorded too, and changes what may be accepted
      return;
    }
    const url = URL.createObjectURL(r.blob);
    if (urlRef.current) URL.revokeObjectURL(urlRef.current);
    urlRef.current = url;
    setBlobUrl(url);
    onOpened();
  }

  return (
    <li className="rounded border p-3" data-testid="evidence-item">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <span className="font-medium">{e.title ?? "Untitled document"}</span>
        <Badge>{e.review_status}</Badge>
      </div>
      <p className="mt-1 text-sm text-muted-foreground">
        {e.doc_type ?? "unknown type"} · submitted {fmt(e.submitted_at)}
      </p>

      {/* ── THE SUBMITTED FILE ─────────────────────────────────────────────────────────────── */}
      <div className="mt-2 text-sm" data-testid="evidence-file-facts">
        {files.kind === "loading" && <p className="text-muted-foreground">Reading the submitted file’s details…</p>}
        {files.kind === "unavailable" && <p>The submitted file’s details could not be read.</p>}
        {files.kind === "ready" && facts == null && <p>No submitted file is recorded for this item.</p>}
        {facts != null && !facts.bound && (
          <p>Sent before files were kept with each submission. Which file was sent is not known.</p>
        )}
        {facts != null && facts.bound && (
          <p>
            Submitted file: version {facts.file_version ?? "—"} · {size(facts.size_bytes)} · {facts.mime_type ?? "unknown type"}
            {facts.sha256 && (
              <>
                {" "}· SHA-256 <code className="text-xs">{facts.sha256.slice(0, 12)}…</code>
              </>
            )}
          </p>
        )}
        {facts?.last_check && (
          <p className="text-muted-foreground" data-testid="evidence-last-check">
            Last file check: {facts.last_check.outcome === "verified" ? "matched the submitted file" : facts.last_check.outcome === "mismatch" ? "did NOT match the submitted file" : "file could not be retrieved"} ({fmt(facts.last_check.at)}).
          </p>
        )}
      </div>

      {canOpen && (
        <div className="mt-2">
          <Button type="button" size="sm" variant="outline" onClick={open} disabled={opening}>
            {opening ? "Opening…" : blobUrl ? "Open submitted file again" : "Open submitted file"}
          </Button>
        </div>
      )}
      {openError && (
        <p role="alert" className="mt-2 rounded border border-red-300 bg-red-50 px-3 py-2 text-sm text-red-700">
          {openError}
        </p>
      )}
      {blobUrl && (
        <>
          <p role="status" className="mt-2 text-sm" data-testid="evidence-opened">
            Opened. These are the exact bytes submitted with this item, checked against its recorded
            digest. Opening the file is not a review decision.
          </p>
          <iframe src={blobUrl} title={`${e.title ?? "Submitted file"} preview`} className="mt-2 h-[600px] w-full rounded border bg-white" />
        </>
      )}

      {e.review_note && <p className="mt-2 text-sm">Note: {e.review_note}</p>}

      {/* ── THE DECISION ───────────────────────────────────────────────────────────────────── */}
      {e.review_status === "received" && (
        <div className="mt-3 flex flex-wrap items-start gap-2">
          {/* The reason sits in the SAME wrapper as the control it explains (the console's audit rule). */}
          <div className="max-w-md space-y-1">
            <Button
              type="button"
              variant="outline"
              disabled={busy || !gate.allowed}
              aria-describedby={gate.allowed ? undefined : reasonId}
              onClick={() => onReview("reviewed_accepted")}
            >
              Record as accepted
            </Button>
            {!gate.allowed && (
              <p id={reasonId} className="text-sm text-muted-foreground" data-testid="accept-reason">
                {gate.reason}
              </p>
            )}
          </div>
          <div>
            <Button type="button" variant="outline" disabled={busy} onClick={() => onReview("reviewed_rejected")}>
              Record as rejected
            </Button>
          </div>
        </div>
      )}
    </li>
  );
}
