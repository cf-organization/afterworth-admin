/**
 * afterworth-api 0079 through the REAL case screen: the file facts are read per case, Accept follows
 * them, and the decision is still the operator's explicit press. Replaced: the lifecycle RPCs and the
 * file-facts read (the Supabase boundary), never the screen or the control.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { CaseFile } from "@/lib/cases/types";
import type { EvidenceFileFacts } from "@/lib/cases/evidenceFiles";

const caseFile: CaseFile = {
  case: {
    case_id: "c1", estate_id: "e1", estate_name: "Rivera Family Estate", status: "open",
    event_type: "death", initiated_at: "2026-08-01T00:00:00Z", updated_at: "2026-08-04T00:00:00Z",
    initiator_capacity: "executor", jurisdiction_context: "US-CA",
    required_level_at_initiation: "attestation", required_level_live: "attestation",
    attained_level: null, decided_at: null, decision_note: null
  },
  initiator: { user_id: "u1", email: null, name: "Dana Fiduciary", capacity: "executor" },
  lifecycle: {
    state: "death_verification_pending", owner_notified_at: null,
    challenge_window_started_at: null, halted_at: null, released_at: null, updated_at: null
  },
  window: { duration: "7 days", configured: true, release_eligible_at: null, elapsed: false },
  // Phase D: this estate has not even reached the window, so the authority refuses on state.
  release_authority: {
    ready: false, refusal_code: "invalid_release_state", case_id: "c1", case_is_current: true,
    lifecycle_state: "death_verification_pending", notice_id: null, generation: null,
    notice_kind: null, notice_accepted_at: null, accepted: false, window_duration: "7 days",
    window_configured: true, release_eligible_at: null, elapsed: false
  },
  owner_notice: [],
  evidence: [{
    evidence_id: "ev1", document_id: "d1", title: "Death certificate",
    doc_type: "death_certificate", uploaded_at: "2026-08-02T00:00:00Z",
    submitted_at: "2026-08-02T01:00:00Z", review_status: "received",
    reviewed_at: null, review_note: null
  }],
  owner_notice_reissue: {
    eligible: false,
    refusal_code: "no_current_notice",
    case_is_current: true,
    lifecycle_state: "death_verified",
    owner_channel_resolvable: true,
    prior_notice_id: null,
    prior_generation: null,
    prior_status: null,
    prior_notice_kind: null,
    prior_failure_class: null,
    prior_accepted: false,
    next_generation: null,
    reissue_reason: null
  },
  release: { reviewer_a: null, viewer_is_reviewer_a: false, authorized: null }
};

const reviewEvidence = vi.fn(async () => "ok");
vi.mock("@/lib/cases/rpc", () => ({
  listCases: vi.fn(), getCase: vi.fn(async () => caseFile),
  reviewEvidence: (...a: unknown[]) => reviewEvidence(...(a as [])), setAttainedLevel: vi.fn(), decideCase: vi.fn(),
  dispatchOwnerNotice: vi.fn(), beginChallengeWindow: vi.fn(), authorizeRelease: vi.fn(),
  reissueOwnerNotice: vi.fn(), ownerNoticeCensus: vi.fn()
}));
let facts: EvidenceFileFacts[] | Error = [];
const getEvidenceFiles = vi.fn(async (_c: string) => { if (facts instanceof Error) throw facts; return facts; });
vi.mock("@/lib/cases/evidenceFiles", async (orig) => ({
  ...(await orig<typeof import("@/lib/cases/evidenceFiles")>()),
  getEvidenceFiles: (c: string) => getEvidenceFiles(c),
}));
vi.mock("next/navigation", () => ({ usePathname: () => "/cases/c1", useRouter: () => ({ replace: vi.fn(), push: vi.fn() }) }));

import CaseDetailPage from "@/app/(dashboard)/cases/[id]/page";

const verified: EvidenceFileFacts = {
  evidence_id: "ev1", bound: true, file_version: 1, size_bytes: 1000, mime_type: "application/pdf",
  sha256: "d".repeat(64), last_check: { outcome: "verified", at: "2026-08-02T02:00:00Z" }, opened_verified_by_me: true,
};
async function item() {
  render(<CaseDetailPage params={{ id: "c1" }} />);
  const li = await screen.findByTestId("evidence-item");
  await waitFor(() => expect(getEvidenceFiles).toHaveBeenCalledWith("c1"));
  return within(li);
}

beforeEach(() => {
  reviewEvidence.mockClear();
  getEvidenceFiles.mockClear();
});

describe("★ the case screen gates Accept on the submitted file", () => {
  it("positive control: verified and opened by this reviewer → Accept records the decision", async () => {
    facts = [verified];
    const li = await item();
    await waitFor(() => expect(li.getByRole("button", { name: "Record as accepted" })).toBeEnabled());
    fireEvent.click(li.getByRole("button", { name: "Record as accepted" }));
    await waitFor(() => expect(reviewEvidence).toHaveBeenCalledWith("ev1", "reviewed_accepted", null));
  });

  it("not opened by this reviewer → Accept is disabled with its reason; Reject still records", async () => {
    facts = [{ ...verified, opened_verified_by_me: false, last_check: null }];
    const li = await item();
    await waitFor(() => expect(li.getByTestId("accept-reason")).toHaveTextContent("Open the submitted file before accepting it."));
    expect(li.getByRole("button", { name: "Record as accepted" })).toBeDisabled();
    fireEvent.click(li.getByRole("button", { name: "Record as rejected" }));
    await waitFor(() => expect(reviewEvidence).toHaveBeenCalledWith("ev1", "reviewed_rejected", null));
  });

  it("the file facts cannot be read (an API without 0079) → fails closed", async () => {
    facts = new Error("Could not find the function");
    const li = await item();
    await waitFor(() => expect(li.getByTestId("accept-reason")).toHaveTextContent("could not be read"));
    expect(li.getByRole("button", { name: "Record as accepted" })).toBeDisabled();
    expect(li.getByRole("button", { name: "Record as rejected" })).toBeEnabled();
  });
});
