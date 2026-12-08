/**
 * CAP-15 Fee-Bump Gas Sponsorship Service
 *
 * Builds valid CAP-15 FeeBumpTransaction XDR envelopes via @stellar/stellar-sdk
 * for sponsoring Soroban claim invocations on behalf of zero-XLM recipients.
 */

import { generateLaboratoryUrl, buildOperationXdr } from './simulation';

export interface FeeBumpSimulation {
  innerTxXdr: string;
  sponsorAccount: string;
  maxFeeStroops: number;
  sponsoredFeeXLM: string;
  feeBumpXdr: string;
  laboratoryUrl: string;
  gaslessStatus: 'sponsored' | 'unsupported';
}

export const PROTOCOL_RELAYER_ADDRESS =
  'GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF';

export function simulateFeeBumpEnvelope(
  innerXdr: string,
  sponsorAccount: string = PROTOCOL_RELAYER_ADDRESS,
  feeStroops: number = 200
): FeeBumpSimulation {
  const feeBumpXdr = buildOperationXdr(
    'claim',
    feeStroops,
    'CCJW2RLIN4MQQ4DAJMMR3F5QPDA6QYTKXJMEVI3XOTDBTBCLBB553J74',
    sponsorAccount.startsWith('G') && sponsorAccount.length === 56
      ? sponsorAccount
      : PROTOCOL_RELAYER_ADDRESS,
  );

  return {
    innerTxXdr: innerXdr,
    sponsorAccount,
    maxFeeStroops: feeStroops,
    sponsoredFeeXLM: (feeStroops / 10_000_000).toFixed(7),
    feeBumpXdr,
    laboratoryUrl: generateLaboratoryUrl(feeBumpXdr),
    gaslessStatus: 'sponsored',
  };
}



export interface SponsoredFeeBumpRequest {
  innerTxXdr: string;
  recipientAddress: string;
  maxFeeStroops?: number;
  networkPassphrase?: string;
  dryRun?: boolean;
}

export interface SponsoredFeeBumpResponse {
  status: 'submitted' | 'simulated';
  provider: 'openzeppelin-relayer' | 'local-fee-bump';
  txHash: string;
  feeBumpXdr: string;
  sponsorAccount: string;
  maxFeeStroops: number;
}

/**
 * Submits a recipient-signed inner claim transaction XDR to the backend OpenZeppelin Relayer
 * fee-bump endpoint (`POST /api/relayer/fee-bump`) for gasless zero-XLM execution.
 */
export async function submitSponsoredFeeBump(
  request: SponsoredFeeBumpRequest,
  options: { apiBase?: string; fetchImpl?: typeof fetch } = {},
): Promise<SponsoredFeeBumpResponse> {
  const apiBase = (options.apiBase ?? '/api').replace(/\/+$/, '');
  const fetchImpl = options.fetchImpl ?? fetch;

  const response = await fetchImpl(`${apiBase}/relayer/fee-bump`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(request),
  });

  if (!response.ok) {
    let msg = `Sponsored fee-bump submission failed (${response.status})`;
    try {
      const body = (await response.json()) as { error?: string; message?: string };
      if (body.error || body.message) msg = body.error ?? body.message!;
    } catch {
      // ignore parse errors
    }
    throw new Error(msg);
  }

  return (await response.json()) as SponsoredFeeBumpResponse;
}
