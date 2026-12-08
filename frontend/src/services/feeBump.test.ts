import { describe, expect, it, vi } from "vitest";
import { submitSponsoredFeeBump } from "./feeBump";

describe("submitSponsoredFeeBump", () => {
  const recipient = "GDIMKSYZWZ6KGL5D6EVVDZYLX6EW4TJXMWF6XO3Q4Y7M3JGALJDXCUG7";

  it("posts innerTxXdr to /api/relayer/fee-bump and returns relayer response", async () => {
    const mockFetch = vi.fn(async () =>
      new Response(
        JSON.stringify({
          status: "submitted",
          provider: "openzeppelin-relayer",
          txHash: "bb".repeat(32),
          feeBumpXdr: "AAAA_FEE_BUMP",
          sponsorAccount: recipient,
          maxFeeStroops: 10000,
        }),
        { status: 200 },
      ),
    );

    const res = await submitSponsoredFeeBump(
      { innerTxXdr: "AAAA_INNER_XDR_PAYLOAD", recipientAddress: recipient, maxFeeStroops: 10000 },
      { apiBase: "https://api.stellarflow.test/api", fetchImpl: mockFetch as unknown as typeof fetch },
    );

    expect(mockFetch).toHaveBeenCalledWith(
      "https://api.stellarflow.test/api/relayer/fee-bump",
      expect.objectContaining({ method: "POST" }),
    );
    expect(res.status).toBe("submitted");
    expect(res.provider).toBe("openzeppelin-relayer");
    expect(res.txHash).toBe("bb".repeat(32));
  });

  it("throws a clear error message when relayer endpoint rejects", async () => {
    const mockFetch = vi.fn(async () =>
      new Response(JSON.stringify({ error: "Invalid innerTxXdr envelope" }), { status: 400 }),
    );

    await expect(
      submitSponsoredFeeBump(
        { innerTxXdr: "bad", recipientAddress: recipient },
        { fetchImpl: mockFetch as unknown as typeof fetch },
      ),
    ).rejects.toThrow(/Invalid innerTxXdr envelope/);
  });
});
