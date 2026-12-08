import { describe, expect, it, vi } from "vitest";
import { TransactionBuilder } from "@stellar/stellar-sdk";
import {
  checkStxTrustline,
  DEFAULT_STX_ISSUER,
  TESTNET_PASSPHRASE,
} from "./stxPegBridge";

const VALID_RECIPIENT = "GDIMKSYZWZ6KGL5D6EVVDZYLX6EW4TJXMWF6XO3Q4Y7M3JGALJDXCUG7";

describe("checkStxTrustline", () => {
  it("returns hasTrustline=true and null XDR when STX trustline exists", async () => {
    const mockFetch = vi.fn(async () =>
      new Response(
        JSON.stringify({
          balances: [
            { asset_type: "native", balance: "100.0000000" },
            {
              asset_type: "credit_alphanum4",
              asset_code: "STX",
              asset_issuer: DEFAULT_STX_ISSUER,
              balance: "0.0000000",
            },
          ],
        }),
        { status: 200 },
      ),
    );

    const res = await checkStxTrustline(
      VALID_RECIPIENT,
      DEFAULT_STX_ISSUER,
      "https://horizon-testnet.stellar.org",
      mockFetch as unknown as typeof fetch,
    );

    expect(mockFetch).toHaveBeenCalledWith(
      `https://horizon-testnet.stellar.org/accounts/${VALID_RECIPIENT}`,
      expect.any(Object),
    );
    expect(res.accountExists).toBe(true);
    expect(res.hasTrustline).toBe(true);
    expect(res.trustlineXdr).toBeNull();
  });

  it("returns hasTrustline=false with valid ChangeTrust XDR when trustline is missing", async () => {
    const mockFetch = vi.fn(async () =>
      new Response(
        JSON.stringify({
          balances: [{ asset_type: "native", balance: "50.0000000" }],
        }),
        { status: 200 },
      ),
    );

    const res = await checkStxTrustline(
      VALID_RECIPIENT,
      DEFAULT_STX_ISSUER,
      "https://horizon-testnet.stellar.org",
      mockFetch as unknown as typeof fetch,
    );

    expect(res.accountExists).toBe(true);
    expect(res.hasTrustline).toBe(false);
    expect(res.trustlineXdr).toBeTruthy();

    const parsedTx = TransactionBuilder.fromXDR(res.trustlineXdr!, TESTNET_PASSPHRASE);
    expect(parsedTx.operations).toHaveLength(1);
    expect(parsedTx.operations[0].type).toBe("changeTrust");
  });

  it("handles 404 unfunded account gracefully with ChangeTrust XDR", async () => {
    const mockFetch = vi.fn(async () => new Response("Not Found", { status: 404 }));

    const res = await checkStxTrustline(
      VALID_RECIPIENT,
      DEFAULT_STX_ISSUER,
      "https://horizon-testnet.stellar.org",
      mockFetch as unknown as typeof fetch,
    );

    expect(res.accountExists).toBe(false);
    expect(res.hasTrustline).toBe(false);
    expect(res.trustlineXdr).toBeTruthy();
  });

  it("rejects invalid non-G recipient addresses", async () => {
    await expect(checkStxTrustline("INVALID_ADDRESS")).rejects.toThrow(/valid G/i);
  });
});
