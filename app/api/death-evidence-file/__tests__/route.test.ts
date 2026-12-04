/**
 * The death-evidence file BFF. Replaced: the server Supabase client (the session cookie) and `fetch`.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

let session: { access_token: string } | null = { access_token: "synthetic-admin-token" };
vi.mock("@/lib/supabase/server", () => ({ createClient: () => ({ auth: { getSession: async () => ({ data: { session } }) } }) }));

import { POST } from "@/app/api/death-evidence-file/route";

const EV = "eeeeeeee-0001-4eee-8eee-eeeeeeeeeeee";
const realFetch = globalThis.fetch;
const fetchMock = vi.fn();
const req = (body: unknown) => ({ json: async () => body }) as never;

beforeEach(() => {
  session = { access_token: "synthetic-admin-token" };
  fetchMock.mockReset();
  globalThis.fetch = fetchMock as unknown as typeof fetch;
  process.env.AFTERWORTH_API_URL = "https://api.synthetic.invalid/";
});
afterEach(() => {
  globalThis.fetch = realFetch;
});

describe("the death-evidence file BFF", () => {
  it("forwards ONLY the receipt id, with the admin's own token, to view_death_evidence — and streams the verified bytes", async () => {
    fetchMock.mockResolvedValueOnce(new Response("%PDF-A", { status: 200, headers: { "content-type": "application/pdf", "x-evidence-sha256": "c".repeat(64) } }));
    const res = await POST(req({ evidenceId: EV.toUpperCase(), documentId: "dddddddd-dddd-4ddd-8ddd-dddddddddddd", path: "x" }));
    expect(res.status).toBe(200);
    expect(await res.text()).toBe("%PDF-A");
    expect(res.headers.get("x-evidence-sha256")).toBe("c".repeat(64));
    expect(res.headers.get("cache-control")).toBe("no-store");
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit & { headers: Record<string, string> }];
    expect(url).toBe("https://api.synthetic.invalid/api/claims/view_death_evidence");
    expect(JSON.parse(String(init.body))).toEqual({ evidenceId: EV }); // nothing else crosses
    expect(init.headers.Authorization).toBe("Bearer synthetic-admin-token");
  });

  it("refuses a body without a receipt id, and an unsigned caller, without calling the API", async () => {
    expect((await POST(req({ evidenceId: "../documents/x" }))).status).toBe(400);
    session = null;
    expect((await POST(req({ evidenceId: EV }))).status).toBe(401);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("a refusal keeps its status and its code — and nothing else from upstream", async () => {
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ error: "evidence_file_mismatch", reason: "upstream words" }), { status: 409 }));
    const res = await POST(req({ evidenceId: EV }));
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: "evidence_file_mismatch" });
  });

  it("an upstream digest header that is not a digest is dropped", async () => {
    fetchMock.mockResolvedValueOnce(new Response("x", { status: 200, headers: { "x-evidence-sha256": "<script>" } }));
    expect((await POST(req({ evidenceId: EV }))).headers.get("x-evidence-sha256")).toBeNull();
  });
});
