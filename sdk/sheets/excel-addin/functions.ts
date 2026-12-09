/**
 * Excel Office.js Custom Functions batching queue for =CVX.METRIC / KPI / SCORE / DEBT.
 * Aggregates concurrent cell evaluations inside a 25ms micro-batch window into a single
 * POST /api/v1/formula/evaluate call (up to 200 cells per request).
 */

export interface QueuedCell {
  fn: 'CVX.METRIC' | 'CVX.KPI' | 'CVX.SCORE' | 'CVX.DEBT';
  symbol: string;
  arg?: string;
  period?: string;
  as_of?: string;
  resolve: (val: number | string | null) => void;
  reject: (err: Error) => void;
}

export class CvxFormulaBatcher {
  private queue: QueuedCell[] = [];
  private timer: ReturnType<typeof setTimeout> | null = null;

  constructor(
    private readonly getApiKey: () => string,
    private readonly baseUrl: string = 'https://convexityos.com'
  ) {}

  enqueue(cell: Omit<QueuedCell, 'resolve' | 'reject'>): Promise<number | string | null> {
    return new Promise((resolve, reject) => {
      this.queue.push({ ...cell, resolve, reject });
      if (this.queue.length >= 200) {
        void this.flush();
      } else if (this.timer === null) {
        this.timer = setTimeout(() => void this.flush(), 25);
      }
    });
  }

  async flush(): Promise<void> {
    if (this.timer !== null) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    if (this.queue.length === 0) return;

    const batch = this.queue.splice(0, 200);
    const payload = {
      cells: batch.map((item, idx) => ({
        cell_id: `xl_${idx}`,
        fn: item.fn,
        symbol: item.symbol,
        arg: item.arg,
        period: item.period ?? 'annual',
        as_of: item.as_of,
      })),
    };

    try {
      const res = await fetch(`${this.baseUrl.replace(/\/$/, '')}/api/v1/formula/evaluate`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${this.getApiKey()}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(payload),
      });
      if (!res.ok) {
        throw new Error(`Convexity HTTP ${res.status}`);
      }
      const env = (await res.json()) as {
        data: Array<{ cell_id: string; value: number | string | null; error: string | null }>;
      };
      const byId = new Map(env.data.map((r) => [r.cell_id, r]));
      batch.forEach((item, idx) => {
        const out = byId.get(`xl_${idx}`);
        if (!out) {
          item.resolve(null);
        } else if (out.error) {
          item.reject(new Error(out.error));
        } else {
          item.resolve(out.value);
        }
      });
    } catch (err) {
      const error = err instanceof Error ? err : new Error(String(err));
      batch.forEach((item) => item.reject(error));
    }
  }
}
