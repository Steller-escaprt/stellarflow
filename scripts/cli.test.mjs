import test from 'node:test';
import assert from 'node:assert/strict';
import { calculateVesting, generateLaboratoryUrl, parseArgs, VERSION, PROTOCOL_VERSION } from '../bin/stellarflow.js';

test('StellarFlow CLI: exports correct version metadata', () => {
  assert.equal(VERSION, '1.0.0');
  assert.equal(PROTOCOL_VERSION, '22');
});

test('StellarFlow CLI: calculateVesting computes linear formula correctly', () => {
  const result = calculateVesting(1000, 100, 20, 50);
  assert.equal(result.vested, 500);
  assert.equal(result.unvested, 500);
  assert.equal(result.percent, '50.00');
  assert.equal(result.cliffReached, true);
  assert.equal(result.velocityPerSec, '10.000000');
});

test('StellarFlow CLI: calculateVesting enforces cliff delay', () => {
  const preCliff = calculateVesting(1000, 100, 50, 25);
  assert.equal(preCliff.vested, 0);
  assert.equal(preCliff.unvested, 1000);
  assert.equal(preCliff.cliffReached, false);
});

test('StellarFlow CLI: generateLaboratoryUrl encodes XDR into Stellar Laboratory viewer link', () => {
  const sampleXdr = 'AAAAAgAAAAB6sF3jB8fNqV6F5nLq1R7m9g2h8s7d8f9a8d7s6f5g4h3j2k1l';
  const url = generateLaboratoryUrl(sampleXdr);
  assert.match(url, /^https:\/\/laboratory\.stellar\.org\/#xdr-viewer\?input=/);
  assert.match(url, /&type=TransactionEnvelope$/);
});

test('StellarFlow CLI: parseArgs handles flags and positionals correctly', () => {
  const args = ['calculate', '--total', '5000', '--duration', '86400', '-v'];
  const { positional, flags } = parseArgs(args);
  assert.equal(positional[0], 'calculate');
  assert.equal(flags.total, '5000');
  assert.equal(flags.duration, '86400');
  assert.equal(flags.v, true);
});

test('StellarFlow CLI: executes sep7 pay command with formatted URI and QR code', () => {
  import('node:child_process').then(({ execSync }) => {
    const stdout = execSync('node bin/stellarflow.js sep7 pay --amount 250 --asset USDC', { encoding: 'utf8' });
    assert.match(stdout, /SEP-0007 STELLAR PAYMENT URI GENERATOR/);
    assert.match(stdout, /web\+stellar:pay\?destination=/);
    assert.match(stdout, /amount=250/);
    assert.match(stdout, /asset_code=USDC/);
  });
});

test('StellarFlow CLI: executes events command and formats contract stream logs', () => {
  import('node:child_process').then(({ execSync }) => {
    const stdout = execSync('node bin/stellarflow.js events --limit 3', { encoding: 'utf8' });
    assert.match(stdout, /SOROBAN RPC CONTRACT EVENT STREAMER \(Protocol 22\)/);
    assert.match(stdout, /Stream\.Created/);
    assert.match(stdout, /Stream\.Claimed/);
  });
});


import { execFileSync } from 'node:child_process';
import { encodeStellarRecipientToBytes32, quotePegConversion } from '../bin/stellarflow.js';

test('StellarFlow CLI: quotePegConversion handles 1-stroop minimum, dust remainder, and G.../C... recipients', () => {
  const gRecipient = 'GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF';
  const cRecipient = 'CCJW2RLIN4MQQ4DAJMMR3F5QPDA6QYTKXJMEVI3XOTDBTBCLBB553J74';

  const gQuote = quotePegConversion('250123456789123456789', gRecipient);
  assert.equal(gQuote.amountStellar7Stroops, '2501234567');
  assert.equal(gQuote.formattedStellarStx, '250.1234567');
  assert.equal(gQuote.dustRemainderBnb18, '89123456789');
  assert.equal(gQuote.recipientBytes32, `0x${'0'.repeat(64)}`);

  const cQuote = quotePegConversion('100000000000', cRecipient);
  assert.equal(cQuote.amountStellar7Stroops, '1');
  assert.equal(cQuote.formattedStellarStx, '0.0000001');
  assert.equal(cQuote.dustRemainderBnb18, '0');
  assert.match(cQuote.recipientBytes32, /^0x[0-9a-f]{64}$/);
});

test('StellarFlow CLI: encodeStellarRecipientToBytes32 rejects invalid checksum and muxed M... addresses', () => {
  assert.throws(
    () => encodeStellarRecipientToBytes32('GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHE'),
    /checksum/i,
  );
  assert.throws(
    () => encodeStellarRecipientToBytes32('MAAAAAAAAAAAJURADBGRP5IYKYMVVNPNZBO4O64K34S64234567890123456789012345'),
    /Invalid Stellar G\.\.\. or C\.\.\. strkey/i,
  );
  assert.throws(() => quotePegConversion('0'), /positive/i);
});

test('StellarFlow CLI: executes peg-quote subcommand with --bnb18 and --recipient', () => {
  const gRecipient = 'GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF';
  const stdout = execFileSync(
    'node',
    ['bin/stellarflow.js', 'peg-quote', '--bnb18', '250123456789123456789', '--recipient', gRecipient],
    { encoding: 'utf8' },
  );
  assert.match(stdout, /1:1 BNB CHAIN \(BEP-20\) -> STELLAR SAC \(STX\) PEG QUOTE/);
  assert.match(stdout, /250\.1234567 STX \(2501234567 stroops\)/);
  assert.match(stdout, /Sub-Stroop Dust:\s+89123456789/);
  assert.match(stdout, new RegExp(`Recipient Bytes32:\\s+0x${'0'.repeat(64)}`));
});
