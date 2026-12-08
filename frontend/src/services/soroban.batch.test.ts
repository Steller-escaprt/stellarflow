import { describe, expect, it, vi } from "vitest";
import {
  MAX_CLAIMABLE_BATCH_SIZE,
  simulateClaimableBatchSummary,
  type ClaimableBatchResponse,
} from "./soroban";

describe("simulateClaimableBatchSummary", () => {
  it("returns empty summary for empty stream list without calling fetcher", async () => {
    const fetcher = vi.fn();
    const res = await simulateClaimableBatchSummary([], fetcher);
    expect(fetcher).not.toHaveBeenCalled();
    expect(res.totalClaimable).toBe(0);
    expect(res.claimableStreamCount).toBe(0);
    expect(res.queriedStreamCount).toBe(0);
    expect(res.chunkCount).toBe(0);
  });

  it("deduplicates IDs and aggregates claimable totals in a single batch when <= 20 streams", async () => {
    const fetcher = vi.fn(async (ids: string[]): Promise<ClaimableBatchResponse> => ({
      amounts: Object.fromEntries(ids.map((id, i) => [id, i === 0 ? 12.5 : i === 1 ? 0 : 7.25])),
      at: 1700000100,
    }));

    const res = await simulateClaimableBatchSummary(["10", "20", "10", "30"], fetcher);
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(fetcher).toHaveBeenCalledWith(["10", "20", "30"]);
    expect(res.totalClaimable).toBe(19.75);
    expect(res.claimableStreamCount).toBe(2);
    expect(res.queriedStreamCount).toBe(3);
    expect(res.chunkCount).toBe(1);
    expect(res.at).toBe(1700000100);
  });

  it("chunks > 20 stream IDs into batches of MAX_CLAIMABLE_BATCH_SIZE (20)", async () => {
    const ids = Array.from({ length: 25 }, (_, i) => String(i + 1));
    const fetcher = vi.fn(async (chunk: string[]): Promise<ClaimableBatchResponse> => ({
      amounts: Object.fromEntries(chunk.map((id) => [id, 2])),
      at: 1700000200,
    }));

    const res = await simulateClaimableBatchSummary(ids, fetcher);
    expect(MAX_CLAIMABLE_BATCH_SIZE).toBe(20);
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(fetcher.mock.calls[0][0]).toHaveLength(20);
    expect(fetcher.mock.calls[1][0]).toHaveLength(5);
    expect(res.totalClaimable).toBe(50);
    expect(res.claimableStreamCount).toBe(25);
    expect(res.queriedStreamCount).toBe(25);
    expect(res.chunkCount).toBe(2);
  });
});
