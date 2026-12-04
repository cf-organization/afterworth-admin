/**
 * The client half of opening a submitted death-evidence file: what it sends, and what it shows.
 * `fetch` and the Supabase client (the session refresh) are the only things replaced.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const refreshSession = vi.fn(async () => ({ error: null }));
const supaRpc = vi.fn();
vi.mock("@/lib/supabase/client", () => ({ createClient: () => ({ auth: { refreshSession }, rpc: supaRpc }) }));

import { getEvidenceFiles, openEvidenceFile } from "@/lib/cases/evidenceFiles";

const EV = "eeeeeeee-0001-4eee-8eee-eeeeeeeeeeee";
const realFetch = globalThis.fetch;
const fetchMock = vi.fn();
beforeEach(() => {
  fetchMock.mockReset();
  refreshSession.mockClear();
  supaRpc.mockReset();
  globalThis.fetch = fetchMock as unknown as typeof fetch;
});
afterEach(() => {
  globalThis.fetch = realFetch;
});
const jsonRes = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

describe("openEvidenceFile", () => {
  it("POSTs ONLY the receipt id to the same-origin BFF, and returns the bytes and the verified digest", async () => {
    fetchMock.mockResolvedValueOnce(new Response("%PDF-A", { status: 200, headers: { "X-Evidence-Sha256": "b".repeat(64) } }));
    const r = await openEvidenceFile(EV);
    expect(r.ok && r.blob.size).toBe(6); // the bytes arrived (jsdom's Blob has no text())
    expect(r.ok && r.sha256).toBe("b".repeat(64));
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("/api/death-evidence-file");
    expect(JSON.parse(String(init.body))).toEqual({ evidenceId: EV });
  });

  it("a stale token is refreshed once and the open retried", async () => {
    fetchMock.mockResolvedValueOnce(jsonRes(403, { error: "stale_token_reauth_required" }));
    fetchMock.mockResolvedValueOnce(new Response("%PDF-A", { status: 200 }));
    expect((await openEvidenceFile(EV)).ok).toBe(true);
    expect(refreshSession).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it.each([
    ["evidence_file_mismatch", 409, "does not match the file that was submitted"],
    ["evidence_file_missing", 409, "could not be retrieved"],
    ["evidence_file_unbound", 409, "Which file was sent is not known"],
    ["mfa_required", 403, "Two-factor authentication is required"],
    ["admin_required", 403, "not authorized"],
  ])("%s → refused with the console's own words", async (code, status, words) => {
    fetchMock.mockResolvedValueOnce(jsonRes(status, { error: code, reason: "<upstream text is never shown>" }));
    const r = await openEvidenceFile(EV);
    expect(r).toMatchObject({ ok: false, code });
    expect(!r.ok && r.reason).toContain(words);
    expect(!r.ok && r.reason).not.toContain("upstream text");
  });

  it("a dropped connection is a refusal, not bytes", async () => {
    fetchMock.mockRejectedValueOnce(new Error("offline"));
    expect(await openEvidenceFile(EV)).toMatchObject({ ok: false, code: "network" });
  });
});

describe("getEvidenceFiles", () => {
  it("calls the admin routine with the case, and a null answer is an empty list", async () => {
    supaRpc.mockResolvedValueOnce({ data: null, error: null });
    expect(await getEvidenceFiles("c1")).toEqual([]);
    expect(supaRpc).toHaveBeenCalledWith("admin_death_evidence_files", { p_case: "c1" });
  });
  it("an older API (no routine) throws, so the page fails closed", async () => {
    supaRpc.mockResolvedValueOnce({ data: null, error: { message: "Could not find the function", code: "PGRST202" } });
    await expect(getEvidenceFiles("c1")).rejects.toThrow();
  });
});
