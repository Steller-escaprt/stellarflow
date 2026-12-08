import { describe, expect, it, vi } from "vitest";
import { nativeToScVal, xdr } from "@stellar/stellar-sdk";
import { processEvent } from "./indexer";

function createInMemoryEventDb() {
  const rows: Array<Record<string, any>> = [];
  const seen = new Set<string>();
  return {
    rows,
    prepare(sql: string) {
      return {
        run(params: Record<string, any>) {
          const dedupKey = `${params.streamId}|${params.eventType}|${params.ledgerSequence}`;
          if (seen.has(dedupKey)) {
            return { changes: 0 };
          }
          seen.add(dedupKey);
          rows.push({
            id: rows.length + 1,
            stream_id: params.streamId,
            event_type: params.eventType,
            ledger_sequence: params.ledgerSequence,
            timestamp: params.timestamp,
            actor: params.actor,
            amount: params.amount,
            metadata: params.metadata,
          });
          return { changes: 1 };
        },
      };
    },
  };
}

function scMap(entries: Record<string, xdr.ScVal>): xdr.ScVal {
  return xdr.ScVal.scvMap(
    Object.entries(entries)
      .sort(([a], [b]) => (a < b ? -1 : 1))
      .map(([k, v]) => new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol(k), val: v })),
  );
}

describe("indexer PegBridge events", () => {
  const recipient = "GCLMHF7LAR34TSELDNEREYPTNE4K7MMESPS62WXE7ZDLPWIJUF3MC5QM";
  const sender = "GBBUI4N57S3TBUZTUKQPKWY5DERT2ZHQN4LLQZ747W7CD5HU3FGHWDH3";
  const messageIdBytes = new Uint8Array(32).fill(0xab);

  it("decodes and persists (Peg, Minted) PegMintedEvent", () => {
    const db = createInMemoryEventDb();
    const event: any = {
      id: "0001-0001",
      ledger: 50100,
      ledgerClosedAt: "2026-12-08T12:00:00Z",
      topic: [xdr.ScVal.scvSymbol("Peg"), xdr.ScVal.scvSymbol("Minted")],
      value: scMap({
        message_id: xdr.ScVal.scvBytes(Buffer.from(messageIdBytes)),
        source_eid: nativeToScVal(30102, { type: "u32" }),
        bnb_sender: xdr.ScVal.scvString("0x1111111111111111111111111111111111111111"),
        stellar_recipient: nativeToScVal(recipient, { type: "address" }),
        amount_stellar_7: nativeToScVal(25_000_000n, { type: "i128" }),
        total_supply_pegged_7: nativeToScVal(125_000_000n, { type: "i128" }),
      }),
    };

    const res = processEvent(db, event);
    expect(res).toBe("inserted");
    expect(db.rows).toHaveLength(1);
    expect(db.rows[0].event_type).toBe("peg_minted");
    expect(db.rows[0].stream_id).toBe(`peg:mint:${"ab".repeat(32)}`);
    expect(db.rows[0].actor).toBe(recipient);
    expect(db.rows[0].amount).toBe(25_000_000);
    const meta = JSON.parse(db.rows[0].metadata);
    expect(meta.sourceEid).toBe(30102);
    expect(meta.totalSupplyPegged7).toBe("125000000");

    // Replaying the same event at the same ledger is deduplicated
    expect(processEvent(db, event)).toBe("deduped");
    expect(db.rows).toHaveLength(1);
  });

  it("decodes and persists (Peg, Burned) PegBurnedForBnbEvent", () => {
    const db = createInMemoryEventDb();
    const event: any = {
      id: "0002-0001",
      ledger: 50105,
      ledgerClosedAt: "2026-12-08T12:05:00Z",
      topic: [xdr.ScVal.scvSymbol("Peg"), xdr.ScVal.scvSymbol("Burned")],
      value: scMap({
        stellar_sender: nativeToScVal(sender, { type: "address" }),
        bnb_recipient_hex: xdr.ScVal.scvString("0x2222222222222222222222222222222222222222"),
        amount_stellar_7: nativeToScVal(10_000_000n, { type: "i128" }),
        amount_bnb_18: nativeToScVal(1_000_000_000_000_000_000n, { type: "i128" }),
        destination_eid: nativeToScVal(30102, { type: "u32" }),
      }),
    };

    const res = processEvent(db, event);
    expect(res).toBe("inserted");
    expect(db.rows).toHaveLength(1);
    expect(db.rows[0].event_type).toBe("peg_burned");
    expect(db.rows[0].actor).toBe(sender);
    expect(db.rows[0].amount).toBe(10_000_000);
    const meta = JSON.parse(db.rows[0].metadata);
    expect(meta.amountBnb18).toBe("1000000000000000000");
    expect(meta.destinationEid).toBe(30102);
  });

  it("skips unknown Peg sub-topics cleanly", () => {
    const db = createInMemoryEventDb();
    const event: any = {
      id: "0003-0001",
      ledger: 50110,
      ledgerClosedAt: "2026-12-08T12:10:00Z",
      topic: [xdr.ScVal.scvSymbol("Peg"), xdr.ScVal.scvSymbol("Unknown")],
      value: scMap({}),
    };
    expect(processEvent(db, event)).toBe("skipped");
    expect(db.rows).toHaveLength(0);
  });
});
