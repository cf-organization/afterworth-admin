/**
 * The owner safety notice, as an operator reads it, in the three states the owner named (2026-12-04):
 *
 *   1. queued with ZERO attempts — "Queued for the next delivery run. No action is needed.";
 *   2. provider accepted — the recorded acceptance time and the release-eligibility time;
 *   3. permanent failure — the failure, and a re-send offered ONLY when the server permits it.
 *
 * ★ EACH STATE IS PAIRED WITH THE NEIGHBOUR IT MUST NOT BE CONFUSED WITH, and only the deciding fact
 * differs between the two renders: attempts 0 vs 2, an acceptance stamp vs none, an eligible verdict vs
 * a refusal. A test that rendered only the target state would pass against a screen that printed the
 * sentence unconditionally.
 *
 * Presentation only. No test here exercises a lifecycle rule, a permission or delivery.
 */
import { describe, expect, it, vi, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { CaseFile, CaseFileNotice, ReissueVerdict, ReleaseAuthority } from "@/lib/cases/types";

const NOTICE: CaseFileNotice = {
  id: "n1",
  channel: "email",
  notice_kind: "death_process.window_opened",
  status: "queued",
  requested_at: "2026-08-04T00:00:00Z",
  dispatched_at: null,
  attempts: 0,
  failure_class: null,
  case_id: "c1",
  generation: 1,
  superseded_by: null,
  is_current: true,
  notice_accepted_at: null,
  claimed_at: null,
};

const AUTHORITY: ReleaseAuthority = {
  ready: false,
  refusal_code: "notice_never_accepted",
  case_id: "c1",
  case_is_current: true,
  lifecycle_state: "challenge_window",
  notice_id: "n1",
  generation: 1,
  notice_kind: "death_process.window_opened",
  notice_accepted_at: null,
  accepted: false,
  window_duration: "7 days",
  window_configured: true,
  release_eligible_at: null,
  elapsed: false,
};

const VERDICT: ReissueVerdict = {
  eligible: false,
  refusal_code: "notice_still_queued",
  case_is_current: true,
  lifecycle_state: "challenge_window",
  owner_channel_resolvable: true,
  prior_notice_id: "n1",
  prior_generation: 1,
  prior_status: "queued",
  prior_notice_kind: "death_process.window_opened",
  prior_failure_class: null,
  prior_accepted: false,
  next_generation: null,
  reissue_reason: null,
};

function caseFile(notice: Partial<CaseFileNotice>, authority: Partial<ReleaseAuthority>, verdict: Partial<ReissueVerdict>): CaseFile {
  return {
    case: {
      case_id: "c1",
      estate_id: "e1",
      estate_name: "Rivera Family Estate",
      status: "verified",
      event_type: "death",
      initiated_at: "2026-08-01T00:00:00Z",
      updated_at: "2026-08-04T00:00:00Z",
      initiator_capacity: "executor",
      jurisdiction_context: "US-CA",
      required_level_at_initiation: "attestation",
      required_level_live: "attestation",
      attained_level: "attestation",
      decided_at: "2026-08-03T00:00:00Z",
      decision_note: null,
    },
    initiator: { user_id: "u1", email: "dana@example.invalid", name: "Dana Fiduciary", capacity: "executor" },
    lifecycle: {
      state: "challenge_window",
      owner_notified_at: "2026-08-04T00:00:00Z",
      challenge_window_started_at: "2026-08-04T00:05:00Z",
      halted_at: null,
      released_at: null,
      updated_at: "2026-08-04T00:05:00Z",
    },
    window: {
      duration: "7 days",
      configured: true,
      release_eligible_at: authority.release_eligible_at ?? null,
      elapsed: false,
    },
    release_authority: { ...AUTHORITY, ...authority },
    owner_notice: [{ ...NOTICE, ...notice }],
    owner_notice_reissue: { ...VERDICT, ...verdict },
    evidence: [],
    release: { reviewer_a: "admin-a", viewer_is_reviewer_a: false, authorized: null },
  } as CaseFile;
}

let current: CaseFile;

vi.mock("@/lib/cases/rpc", () => ({
  listCases: vi.fn(async () => []),
  getCase: vi.fn(async () => current),
  reviewEvidence: vi.fn(),
  setAttainedLevel: vi.fn(),
  decideCase: vi.fn(),
  dispatchOwnerNotice: vi.fn(),
  beginChallengeWindow: vi.fn(),
  authorizeRelease: vi.fn(),
  reissueOwnerNotice: vi.fn(),
  ownerNoticeCensus: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  usePathname: () => "/cases",
  useRouter: () => ({ replace: vi.fn(), push: vi.fn() }),
}));

import CaseDetailPage from "@/app/(dashboard)/cases/[id]/page";
import { dispatchOwnerNotice, reissueOwnerNotice } from "@/lib/cases/rpc";

beforeEach(() => {
  vi.clearAllMocks();
});

async function show(file: CaseFile) {
  current = file;
  const r = render(<CaseDetailPage params={{ id: "c1" }} />);
  // Positive control for every absence below: the case rendered.
  await screen.findByRole("heading", { name: "Rivera Family Estate", level: 1 });
  const status = screen.queryByTestId("owner-notice-status");
  return { r, status: (status?.textContent ?? "").toLowerCase(), page: (document.body.textContent ?? "").toLowerCase() };
}

const QUEUED_COPY = "queued for the next delivery run. no action is needed.";

describe("1 · queued with zero attempts", () => {
  it("says it is queued for the next delivery run and that no action is needed", async () => {
    const file = caseFile({ status: "queued", attempts: 0 }, {}, {});
    expect(file.owner_notice[0]!.attempts).toBe(0); // precondition
    const { status, page } = await show(file);

    expect(status).toContain(QUEUED_COPY);
    // ★ THE MISLEADING INSTRUCTION IS GONE. The release refusal used to tell the operator to re-send a
    // notice the server refuses to re-send, because it has simply not been tried yet.
    expect(screen.getAllByText(/provider has not accepted/i).length).toBeGreaterThan(0);
    expect(page).not.toContain("re-send the notice");
    // The release refusal itself says why: queued for the next run. (Not satisfied by the status block,
    // whose sentence ends at "run." — mutation-proven: without this, dropping the queued branch survived.)
    expect(screen.getAllByText(/queued for the next delivery run, and no action is needed/i).length).toBeGreaterThan(0);
    // The server still refuses the re-send, and the control still says so.
    expect(screen.getByRole("button", { name: "Re-send owner safety notice" })).toBeDisabled();
    expect(page).not.toContain("drain");
    expect(page).not.toContain("delivered");
    expect(reissueOwnerNotice).not.toHaveBeenCalled();
    expect(dispatchOwnerNotice).not.toHaveBeenCalled();
  });

  it("does NOT say so once a delivery attempt has been made (waiting on a retry is not 'not reached yet')", async () => {
    const file = caseFile({ status: "queued", attempts: 2 }, {}, {});
    expect(file.owner_notice[0]!.attempts).toBeGreaterThan(0); // precondition: only the attempt count differs
    const { status, page } = await show(file);

    expect(status).toBe("");
    expect(page).not.toContain(QUEUED_COPY);
    expect(page).toContain("notice queued"); // the per-notice label still renders
  });
});

describe("2 · provider accepted", () => {
  it("shows the recorded acceptance time and the release-eligibility time", async () => {
    const file = caseFile(
      { status: "dispatched", attempts: 1, dispatched_at: "2026-08-04T00:01:00Z", notice_accepted_at: "2026-08-04T00:01:30Z" },
      { refusal_code: "release_window_not_elapsed", accepted: true, notice_accepted_at: "2026-08-04T00:01:30Z", release_eligible_at: "2026-08-11T00:01:30Z" },
      { refusal_code: "notice_already_accepted", prior_status: "dispatched", prior_accepted: true }
    );
    const { status, page } = await show(file);

    expect(status).toContain("the email provider accepted this notice at 2026-08-04 00:01 utc.");
    expect(status).toContain("release becomes possible at 2026-08-11 00:01 utc.");
    expect(page).not.toContain(QUEUED_COPY);
    expect(page).not.toContain("delivered");
  });

  it("shows no acceptance time for a dispatched notice with no acceptance record", async () => {
    // Precondition: the same notice, minus only the acceptance stamp.
    const file = caseFile({ status: "dispatched", attempts: 1, dispatched_at: "2026-08-04T00:01:00Z", notice_accepted_at: null }, {}, {});
    const { status, page } = await show(file);

    expect(status).toBe("");
    expect(page).not.toContain("accepted this notice at");
    expect(page).toContain("legacy acceptance fact unavailable");
  });

  it("says so when the window is not configured rather than inventing a date", async () => {
    const file = caseFile(
      { status: "dispatched", attempts: 1, notice_accepted_at: "2026-08-04T00:01:30Z" },
      { refusal_code: "release_window_not_configured", accepted: true, notice_accepted_at: "2026-08-04T00:01:30Z", window_configured: false, release_eligible_at: null },
      { refusal_code: "notice_already_accepted" }
    );
    const { status } = await show(file);
    expect(status).toContain("accepted this notice at 2026-08-04 00:01 utc.");
    expect(status).toContain("no challenge window is configured");
    expect(status).not.toContain("release becomes possible at");
  });
});

describe("3 · permanent failure", () => {
  it("shows the failure and offers a re-send when the server permits it", async () => {
    const file = caseFile(
      { status: "failedPermanent", attempts: 3, failure_class: "provider_rejected" },
      {},
      { eligible: true, refusal_code: null, prior_status: "failedPermanent", next_generation: 2, reissue_reason: "prior_failed_permanent" }
    );
    const { status } = await show(file);

    expect(status).toContain("sending failed permanently (provider_rejected). it will not be retried.");
    expect(status).toContain("the server permits a re-send.");
    await userEvent.type(screen.getByLabelText("Reason (required)"), "provider rejected the first notice");
    expect(screen.getByRole("button", { name: "Re-send owner safety notice" })).toBeEnabled();
    // Showing the control is not sending: nothing was called.
    expect(reissueOwnerNotice).not.toHaveBeenCalled();
  });

  it("shows the failure and offers NO re-send when the server refuses it", async () => {
    // Precondition: the same failed notice, and only the server's verdict differs.
    const file = caseFile(
      { status: "failedPermanent", attempts: 3, failure_class: "provider_rejected" },
      {},
      { eligible: false, refusal_code: "owner_channel_unreachable", owner_channel_resolvable: false, prior_status: "failedPermanent" }
    );
    const { status, page } = await show(file);

    expect(status).toContain("sending failed permanently (provider_rejected).");
    expect(status).not.toContain("permits a re-send");
    expect(status).toContain("it cannot be re-sent. no email address resolves");
    await userEvent.type(screen.getByLabelText("Reason (required)"), "anything");
    expect(screen.getByRole("button", { name: "Re-send owner safety notice" })).toBeDisabled();
    // ★ AND THE RELEASE REFUSAL DOES NOT TELL THE OPERATOR TO DO WHAT THE SERVER WILL NOT ALLOW.
    expect(page).toContain("provider has not accepted");
    expect(page).not.toContain("re-send the notice");
  });
});
