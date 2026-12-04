/**
 * afterworth-api 0079 — the reviewer opens the exact bytes bound to ONE receipt, and only then may
 * accept it. Opening is not a decision.
 *
 * ★ RENDER TESTS. The control is rendered and pressed; nothing here matches source text.
 * ★ EACH REFUSAL HAS A FIXTURE WHERE IT IS THE ONLY REASON. Every gated case below differs from the
 *   accept-enabled positive control in exactly one fact, so a disabled button cannot be explained by
 *   something else.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { CaseFileEvidence } from "@/lib/cases/types";
import type { EvidenceFileFacts, EvidenceFilesState } from "@/lib/cases/evidenceFiles";

const openMock = vi.fn();
vi.mock("@/lib/cases/evidenceFiles", async (orig) => {
  const real = await orig<typeof import("@/lib/cases/evidenceFiles")>();
  return { ...real, openEvidenceFile: (id: string) => openMock(id) };
});

import { EvidenceFileReview } from "@/components/cases/EvidenceFileReview";

const EV = "eeeeeeee-0001-4eee-8eee-eeeeeeeeeeee";
const evidence: CaseFileEvidence = {
  evidence_id: EV, document_id: "d1", title: "Death certificate", doc_type: "death_certificate",
  uploaded_at: "2026-12-01T00:00:00Z", submitted_at: "2026-12-02T00:00:00Z", review_status: "received",
  reviewed_at: null, review_note: null,
};
const verifiedByMe: EvidenceFileFacts = {
  evidence_id: EV, bound: true, file_version: 1, size_bytes: 2048, mime_type: "application/pdf",
  sha256: "a".repeat(64), last_check: { outcome: "verified", at: "2026-12-02T01:00:00Z" }, opened_verified_by_me: true,
};
const ready = (f: Partial<EvidenceFileFacts> | null): EvidenceFilesState =>
  ({ kind: "ready", byId: new Map(f == null ? [] : [[EV, { ...verifiedByMe, ...f }]]) });

function draw(files: EvidenceFilesState, extra: Partial<CaseFileEvidence> = {}) {
  const onReview = vi.fn();
  const onOpened = vi.fn();
  render(<EvidenceFileReview evidence={{ ...evidence, ...extra }} files={files} busy={false} onReview={onReview} onOpened={onOpened} />);
  return { onReview, onOpened };
}
const accept = () => screen.getByRole("button", { name: "Record as accepted" });
const reject = () => screen.getByRole("button", { name: "Record as rejected" });

beforeEach(() => {
  openMock.mockReset();
  (URL as unknown as { createObjectURL: unknown }).createObjectURL = vi.fn(() => "blob:local/1");
  (URL as unknown as { revokeObjectURL: unknown }).revokeObjectURL = vi.fn();
});

describe("★ accept is offered only for a file THIS reviewer opened and the server verified", () => {
  it("positive control: verified, opened by me → accept is enabled and records the decision", () => {
    const { onReview } = draw(ready({}));
    expect(accept()).toBeEnabled();
    expect(screen.queryByTestId("accept-reason")).toBeNull();
    fireEvent.click(accept());
    expect(onReview).toHaveBeenCalledWith("reviewed_accepted");
  });

  it.each([
    ["never opened", { last_check: null, opened_verified_by_me: false }, "Open the submitted file before accepting it."],
    ["verified, but not by this reviewer since the last failed check (another reviewer's open, or my own from before it)", { opened_verified_by_me: false }, "Open the file yourself before accepting it. Only your own successful check, made after any failed one, counts."],
    ["the latest check did not match", { last_check: { outcome: "mismatch", at: "2026-12-02T02:00:00Z" } }, "The stored file does not match the file that was submitted. It cannot be accepted."],
    ["the stored file is missing", { last_check: { outcome: "missing", at: "2026-12-02T02:00:00Z" } }, "The submitted file could not be retrieved. It cannot be accepted."],
    ["a legacy receipt with no bound file", { bound: false, file_version: null, size_bytes: null, mime_type: null, sha256: null, last_check: null, opened_verified_by_me: false }, "This item was sent before files were kept with each submission. Which file was sent is not known, so it cannot be opened or accepted."],
  ] as const)("%s → accept is disabled, the reason is shown and named by the button; reject still works", (_n, over, reason) => {
    const { onReview } = draw(ready(over as Partial<EvidenceFileFacts>));
    expect(accept()).toBeDisabled();
    expect(screen.getByTestId("accept-reason")).toHaveTextContent(reason);
    expect(accept()).toHaveAttribute("aria-describedby", screen.getByTestId("accept-reason").id);
    fireEvent.click(reject());
    expect(onReview).toHaveBeenCalledWith("reviewed_rejected");
  });

  it("fails CLOSED when the file facts could not be read, or are still loading", () => {
    draw({ kind: "unavailable" });
    expect(accept()).toBeDisabled();
    expect(reject()).toBeEnabled();
  });
  it("fails closed while loading", () => {
    draw({ kind: "loading" });
    expect(accept()).toBeDisabled();
  });
  it("fails closed when the server lists no file for this receipt", () => {
    draw(ready(null));
    expect(accept()).toBeDisabled();
    expect(screen.queryByRole("button", { name: /Open submitted file/ })).toBeNull();
  });
});

describe("★ opening is not a decision", () => {
  it("opens the bytes of THIS receipt, shows them, says it is not a decision — and records NO review", async () => {
    openMock.mockResolvedValueOnce({ ok: true, blob: new Blob(["%PDF-A"]), sha256: "a".repeat(64) });
    const { onReview, onOpened } = draw(ready({ last_check: null, opened_verified_by_me: false }));
    fireEvent.click(screen.getByRole("button", { name: "Open submitted file" }));
    await waitFor(() => screen.getByTestId("evidence-opened"));
    expect(openMock).toHaveBeenCalledWith(EV);
    expect(screen.getByTestId("evidence-opened")).toHaveTextContent("Opening the file is not a review decision.");
    expect(screen.getByTitle("Death certificate preview")).toHaveAttribute("src", "blob:local/1");
    expect(onOpened).toHaveBeenCalledTimes(1); // the facts are read again; the gate is the server's answer
    expect(onReview).not.toHaveBeenCalled();
    // The facts passed in still say "not opened", so accept stays disabled until the server says otherwise.
    expect(accept()).toBeDisabled();
  });

  it("a refused open shows the reason, shows no bytes, and still records no review", async () => {
    openMock.mockResolvedValueOnce({ ok: false, code: "evidence_file_mismatch", reason: "The stored file does not match the file that was submitted. It cannot be accepted." });
    const { onReview, onOpened } = draw(ready({ last_check: null, opened_verified_by_me: false }));
    fireEvent.click(screen.getByRole("button", { name: "Open submitted file" }));
    await waitFor(() => screen.getByRole("alert"));
    expect(screen.getByRole("alert")).toHaveTextContent("does not match");
    expect(screen.queryByTestId("evidence-opened")).toBeNull();
    expect(screen.queryByTitle("Death certificate preview")).toBeNull();
    expect(onOpened).toHaveBeenCalledTimes(1); // a failed check is recorded too
    expect(onReview).not.toHaveBeenCalled();
  });

  it("a legacy receipt offers no Open at all", () => {
    draw(ready({ bound: false, last_check: null, opened_verified_by_me: false }));
    expect(screen.queryByRole("button", { name: /Open submitted file/ })).toBeNull();
  });

  it("a decided receipt still opens, and offers no decision buttons", () => {
    draw(ready({}), { review_status: "reviewed_accepted" });
    expect(screen.getByRole("button", { name: "Open submitted file" })).toBeEnabled();
    expect(screen.queryByRole("button", { name: "Record as accepted" })).toBeNull();
  });
});
