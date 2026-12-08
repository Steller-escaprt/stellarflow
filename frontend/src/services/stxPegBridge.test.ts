import { describe, it, expect } from 'vitest';
import { StrKey } from '@stellar/stellar-sdk';
import {
  stellarRecipientToBytes32,
  evmAddressToBytes32,
  convertBnb18ToStellar7,
  deriveStxSacAddress,
  buildStxTrustlineTxXdr,
  DEFAULT_STX_ISSUER,
  BNB_CHAIN_EID,
  STELLAR_TESTNET_EID,
  STELLAR_MAINNET_EID,
  BNB18_TO_STELLAR7_SCALE,
} from './stxPegBridge';

describe('1:1 BNB Chain (BEP-20) <-> Stellar SAC (STX) Peg Bridge Service', () => {
  const sampleGAddress = DEFAULT_STX_ISSUER;
  const sampleContractId =
    'CCJW2RLIN4MQQ4DAJMMR3F5QPDA6QYTKXJMEVI3XOTDBTBCLBB553J74';

  it('encodes Stellar G... and C... addresses into raw 32-byte hex payloads without version/checksum', () => {
    const gBytes32 = stellarRecipientToBytes32(sampleGAddress);
    const cBytes32 = stellarRecipientToBytes32(sampleContractId);

    expect(gBytes32).toMatch(/^0x[0-9a-f]{64}$/);
    expect(cBytes32).toMatch(/^0x[0-9a-f]{64}$/);
    // All-zero Ed25519 public key decodes to 64 zero hex characters
    expect(gBytes32).toBe(`0x${'0'.repeat(64)}`);
  });

  it('rejects invalid checksums, muxed M... addresses, and malformed strkeys in stellarRecipientToBytes32', () => {
    // Flip last checksum character of valid G... and C... addresses
    const badChecksumG = `${sampleGAddress.slice(0, -1)}E`;
    const badChecksumC = `${sampleContractId.slice(0, -1)}5`;
    // Valid Stellar muxed account (M...) address
    const muxedAddress =
      'MAAAAAAAAAAAJURADBGRP5IYKYMVVNPNZBO4O64K34S64234567890123456789012345';

    expect(() => stellarRecipientToBytes32(badChecksumG)).toThrow(
      /Invalid Stellar G\.\.\. or C\.\.\. strkey/,
    );
    expect(() => stellarRecipientToBytes32(badChecksumC)).toThrow(
      /Invalid Stellar G\.\.\. or C\.\.\. strkey/,
    );
    expect(() => stellarRecipientToBytes32(muxedAddress)).toThrow(
      /Invalid Stellar G\.\.\. or C\.\.\. strkey/,
    );
    expect(() => stellarRecipientToBytes32('')).toThrow(
      /Invalid Stellar G\.\.\. or C\.\.\. strkey/,
    );
  });

  it('left-pads 20-byte BNB Chain EVM addresses to 32-byte hex payloads', () => {
    const bnbAddr = '0x71C7656EC7ab88b098defB751B7401B5f6d8976F';
    const padded = evmAddressToBytes32(bnbAddr);
    expect(padded).toBe(
      '0x00000000000000000000000071c7656ec7ab88b098defb751b7401b5f6d8976f',
    );
  });

  it('converts 18-decimal BNB BEP-20 STX amounts to 7-decimal Stellar SAC stroops with exact dust accounting', () => {
    // 250.123456789123456789 STX on BNB Chain (18 decimals)
    const quote = convertBnb18ToStellar7('250123456789123456789');
    expect(quote.amountStellar7Stroops).toBe('2501234567');
    expect(quote.formattedStellarStx).toBe('250.1234567');
    expect(quote.dustRemainderBnb18).toBe('89123456789');
    expect(quote.sourceChainEid).toBe(BNB_CHAIN_EID);
    expect(quote.destinationChainEid).toBe(STELLAR_TESTNET_EID);
  });

  it('handles 1-stroop minimum (100_000_000_000n) and sub-stroop dust truncation boundaries', () => {
    // Exact 1 stroop = 10^11 wei-units
    const oneStroop = convertBnb18ToStellar7(100_000_000_000n);
    expect(oneStroop.amountBnb18).toBe('100000000000');
    expect(oneStroop.amountStellar7Stroops).toBe('1');
    expect(oneStroop.formattedStellarStx).toBe('0.0000001');
    expect(oneStroop.dustRemainderBnb18).toBe('0');

    // Maximum sub-stroop dust (10^11 - 1) truncates to 0 stroops with full dust preserved
    const maxSubStroopDust = convertBnb18ToStellar7(BNB18_TO_STELLAR7_SCALE - 1n);
    expect(maxSubStroopDust.amountStellar7Stroops).toBe('0');
    expect(maxSubStroopDust.formattedStellarStx).toBe('0.0000000');
    expect(maxSubStroopDust.dustRemainderBnb18).toBe('99999999999');

    // Minimum positive 1 wei-unit truncates to 0 stroops with 1 dust remainder
    const oneWei = convertBnb18ToStellar7(1n);
    expect(oneWei.amountStellar7Stroops).toBe('0');
    expect(oneWei.formattedStellarStx).toBe('0.0000000');
    expect(oneWei.dustRemainderBnb18).toBe('1');

    // 1 stroop + 1 wei preserves 1 stroop and 1 dust
    const oneStroopPlusOneWei = convertBnb18ToStellar7(100_000_000_001n);
    expect(oneStroopPlusOneWei.amountStellar7Stroops).toBe('1');
    expect(oneStroopPlusOneWei.formattedStellarStx).toBe('0.0000001');
    expect(oneStroopPlusOneWei.dustRemainderBnb18).toBe('1');
  });

  it('handles i128::MAX boundary values and rejects zero or negative amounts', () => {
    const i128Max = (1n << 127n) - 1n; // 170141183460469231731687303715884105727n
    const maxQuote = convertBnb18ToStellar7(i128Max, STELLAR_MAINNET_EID);
    const expectedStroops = i128Max / BNB18_TO_STELLAR7_SCALE;
    const expectedDust = i128Max % BNB18_TO_STELLAR7_SCALE;

    expect(maxQuote.amountBnb18).toBe(i128Max.toString());
    expect(maxQuote.amountStellar7Stroops).toBe(expectedStroops.toString());
    expect(maxQuote.dustRemainderBnb18).toBe(expectedDust.toString());
    expect(
      BigInt(maxQuote.amountStellar7Stroops) * BNB18_TO_STELLAR7_SCALE +
        BigInt(maxQuote.dustRemainderBnb18),
    ).toBe(i128Max);
    expect(maxQuote.destinationChainEid).toBe(STELLAR_MAINNET_EID);

    expect(() => convertBnb18ToStellar7(0n)).toThrow(/must be positive/i);
    expect(() => convertBnb18ToStellar7(-1n)).toThrow(/must be positive/i);
  });

  it('derives a valid deterministic C... SAC contract address for classic STX asset', () => {
    const sacId = deriveStxSacAddress(sampleGAddress);
    expect(StrKey.isValidContract(sacId)).toBe(true);
    expect(sacId.startsWith('C')).toBe(true);
    expect(sacId).toHaveLength(56);
  });

  it('builds a valid ChangeTrust transaction XDR so pegged STX appears in Stellar wallets', () => {
    const xdr = buildStxTrustlineTxXdr(sampleGAddress, sampleGAddress, '500000');
    expect(typeof xdr).toBe('string');
    expect(xdr.length).toBeGreaterThan(40);
  });
});
