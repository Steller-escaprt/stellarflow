import {
  Keypair,
  Networks,
  StrKey,
  Transaction,
  TransactionBuilder,
} from "@stellar/stellar-sdk";
import { z } from "zod";

export const MAX_SPONSORED_FEE_STROOPS = 1_000_000;
export const DEFAULT_SPONSORED_FEE_STROOPS = 10_000;

export const feeBumpRequestSchema = z.object({
  innerTxXdr: z.string().min(16, "innerTxXdr must be a non-empty base64 XDR envelope"),
  recipientAddress: z
    .string()
    .refine((v) => StrKey.isValidEd25519PublicKey(v), "recipientAddress must be a valid G... Stellar public key"),
  maxFeeStroops: z
    .number()
    .int()
    .min(100)
    .max(MAX_SPONSORED_FEE_STROOPS)
    .optional()
    .default(DEFAULT_SPONSORED_FEE_STROOPS),
  networkPassphrase: z.string().min(1).optional().default(Networks.TESTNET),
  dryRun: z.boolean().optional().default(false),
});

export type FeeBumpRequest = z.infer<typeof feeBumpRequestSchema>;

export interface FeeBumpSubmissionResult {
  status: "submitted" | "simulated";
  provider: "openzeppelin-relayer" | "local-fee-bump";
  txHash: string;
  feeBumpXdr: string;
  sponsorAccount: string;
  maxFeeStroops: number;
}

export interface OzRelayerOptions {
  relayerUrl?: string;
  relayerApiKey?: string;
  sponsorSecret?: string;
  fetchImpl?: typeof fetch;
}

/**
 * Wraps an inner signed Stellar/Soroban Transaction XDR in a CAP-15 FeeBumpTransaction
 * and submits it via the OpenZeppelin Relayer plugin (when configured) or returns the
 * signed FeeBumpTransaction envelope for gasless zero-XLM recipient claims.
 */
export async function sponsorFeeBumpTransaction(
  rawInput: unknown,
  options: OzRelayerOptions = {},
): Promise<FeeBumpSubmissionResult> {
  const input = feeBumpRequestSchema.parse(rawInput);

  let parsedInner: ReturnType<typeof TransactionBuilder.fromXDR>;
  try {
    parsedInner = TransactionBuilder.fromXDR(input.innerTxXdr, input.networkPassphrase);
  } catch (err) {
    throw new Error(
      `Invalid innerTxXdr envelope: ${err instanceof Error ? err.message : String(err)}`,
    );
  }

  if (!(parsedInner instanceof Transaction)) {
    throw new Error("innerTxXdr must be an inner Transaction (nested FeeBumpTransaction is not supported)");
  }

  const relayerUrl = options.relayerUrl ?? process.env.OZ_RELAYER_URL;
  const relayerApiKey = options.relayerApiKey ?? process.env.OZ_RELAYER_API_KEY;
  const sponsorSecret = options.sponsorSecret ?? process.env.RELAYER_SPONSOR_SECRET;
  const fetchImpl = options.fetchImpl ?? fetch;

  // Mode 1: OpenZeppelin Relayer HTTP plugin dispatch
  if (relayerUrl && !input.dryRun) {
    const endpoint = `${relayerUrl.replace(/\/+$/, "")}/api/v1/relayers/stellar/fee-bump`;
    const response = await fetchImpl(endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(relayerApiKey ? { Authorization: `Bearer ${relayerApiKey}` } : {}),
      },
      body: JSON.stringify({
        transaction_xdr: input.innerTxXdr,
        recipient: input.recipientAddress,
        max_fee_stroops: input.maxFeeStroops,
        network_passphrase: input.networkPassphrase,
      }),
    });

    if (!response.ok) {
      const errText = await response.text().catch(() => "");
      throw new Error(`OpenZeppelin Relayer rejected fee-bump (${response.status}): ${errText}`);
    }

    const data = (await response.json()) as {
      hash?: string;
      txHash?: string;
      fee_bump_xdr?: string;
      feeBumpXdr?: string;
      sponsor?: string;
    };

    const txHash = data.txHash ?? data.hash;
    if (!txHash) {
      throw new Error("OpenZeppelin Relayer response missing transaction hash");
    }

    return {
      status: "submitted",
      provider: "openzeppelin-relayer",
      txHash,
      feeBumpXdr: data.feeBumpXdr ?? data.fee_bump_xdr ?? input.innerTxXdr,
      sponsorAccount: data.sponsor ?? input.recipientAddress,
      maxFeeStroops: input.maxFeeStroops,
    };
  }

  // Mode 2: Local CAP-15 FeeBumpTransaction construction (signed by sponsor keypair or ephemeral simulation key)
  const sponsorKeypair = sponsorSecret ? Keypair.fromSecret(sponsorSecret) : Keypair.random();
  const feeBumpTx = TransactionBuilder.buildFeeBumpTransaction(
    sponsorKeypair.publicKey(),
    String(input.maxFeeStroops),
    parsedInner,
    input.networkPassphrase,
  );
  feeBumpTx.sign(sponsorKeypair);

  return {
    status: input.dryRun || !sponsorSecret ? "simulated" : "submitted",
    provider: "local-fee-bump",
    txHash: Buffer.from(feeBumpTx.hash()).toString("hex"),
    feeBumpXdr: feeBumpTx.toXDR(),
    sponsorAccount: sponsorKeypair.publicKey(),
    maxFeeStroops: input.maxFeeStroops,
  };
}
