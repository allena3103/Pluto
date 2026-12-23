// Pure scoring for the search benchmark.

/** 1-based position of the correct page in the results, or null when it is not among them. */
export function rankOf(hits: readonly { file_id: string; page_number: number }[], fileId: string, page: number): number | null {
  const index = hits.findIndex((hit) => hit.file_id === fileId && hit.page_number === page);
  return index === -1 ? null : index + 1;
}

/** Nearest-rank percentile: always a value that was actually measured. */
export function percentile(values: readonly number[], p: number): number {
  if (values.length === 0) throw new Error("percentile of no values");
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.max(0, Math.ceil((p / 100) * sorted.length) - 1)]!;
}

export interface Latency {
  calls: number;
  medianMs: number;
  p95Ms: number;
  maxMs: number;
}

export function latency(ms: readonly number[]): Latency {
  const round = (value: number) => Math.round(value * 10) / 10;
  return {
    calls: ms.length,
    medianMs: round(percentile(ms, 50)),
    p95Ms: round(percentile(ms, 95)),
    maxMs: round(percentile(ms, 100)),
  };
}

export interface Score {
  questions: number;
  top1: number;
  top3: number;
  noResult: number;
}

export function score(results: readonly { rank: number | null; hits: number }[]): Score {
  return {
    questions: results.length,
    top1: results.filter((r) => r.rank === 1).length,
    top3: results.filter((r) => r.rank !== null && r.rank <= 3).length,
    noResult: results.filter((r) => r.hits === 0).length,
  };
}
