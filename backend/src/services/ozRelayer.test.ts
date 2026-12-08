import { describe, expect, it, vi } from "vitest";
import {
  Account,
  FeeBumpTransaction,
  Keypair,
  Networks,
  Operation,
  TransactionBuilder,
} from "@stellar/stellar-sdk";
import { sponsorFeeBumpTransaction } from "./ozRelayer";

function buildSignedInnerTx(sourceKp: Keypair): string {
  const account = new Account(sourceKp.publicKey(), "100");
  const tx = new TransactionBuilder(account, {
    fee: "100",
    networkPassphrase: Networks.TESTNET,
  })
    .addOperation(Operation.setOptions({}))
    .setTimeout(60)
    .build();
  tx.sign(sourceKp);
  return tx.toXDR();
}

describe("sponsorFeeBumpTransaction (OpenZeppelin Relayer / CAP-15)", () => {
  const recipientKp = Keypair.random();
  const sponsorKp = Keypair.random();

  it("wraps an inner signed Transaction into a valid CAP-15 FeeBumpTransaction", async () => {
    const innerTxXdr = buildSignedInnerTx(recipientKp);
    const res = await sponsorFeeBumpTransaction(
      {
        innerTxXdr,
        recipientAddress: recipientKp.publicKey(),
        maxFeeStroops: 5000,
        dryRun: true,
      },
      { sponsorSecret: sponsorKp.secret() },
    );

    expect(res.status).toBe("simulated");
    expect(res.provider).toBe("local-fee-bump");
    expect(res.sponsorAccount).toBe(sponsorKp.publicKey());
    expect(res.txHash).toMatch(/^[0-9a-f]{64}$/);

    const parsed = TransactionBuilder.fromXDR(res.feeBumpXdr, Networks.TESTNET);
    expect(parsed).toBeInstanceOf(FeeBumpTransaction);
    expect((parsed as FeeBumpTransaction).feeSource).toBe(sponsorKp.publicKey());
  });

  it("dispatches to OpenZeppelin Relayer plugin endpoint when relayerUrl is configured", async () => {
    const innerTxXdr = buildSignedInnerTx(recipientKp);
    const mockFetch = vi.fn(async () =>
      new Response(
        JSON.stringify({
          txHash: "aa".repeat(32),
          feeBumpXdr: innerTxXdr,
          sponsor: sponsorKp.publicKey(),
        }),
        { status: 200 },
      ),
    );

    const res = await sponsorFeeBumpTransaction(
      {
        innerTxXdr,
        recipientAddress: recipientKp.publicKey(),
        maxFeeStroops: 12000,
      },
      {
        relayerUrl: "https://relayer.openzeppelin.test",
        relayerApiKey: "test-key",
        fetchImpl: mockFetch as unknown as typeof fetch,
      },
    );

    expect(mockFetch).toHaveBeenCalledWith(
      "https://relayer.openzeppelin.test/api/v1/relayers/stellar/fee-bump",
      expect.objectContaining({ method: "POST" }),
    );
    expect(res.status).toBe("submitted");
    expect(res.provider).toBe("openzeppelin-relayer");
    expect(res.txHash).toBe("aa".repeat(32));
  });

  it("rejects invalid recipient strkey and excessive maxFeeStroops", async () => {
    const innerTxXdr = buildSignedInnerTx(recipientKp);
    await expect(
      sponsorFeeBumpTransaction({
        innerTxXdr,
        recipientAddress: "NOT_A_STELLAR_KEY",
      }),
    ).rejects.toThrow();

    await expect(
      sponsorFeeBumpTransaction({
        innerTxXdr,
        recipientAddress: recipientKp.publicKey(),
        maxFeeStroops: 99_999_999,
      }),
    ).rejects.toThrow();
  });
});
