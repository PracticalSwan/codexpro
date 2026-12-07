// Fixed-duration windows, with a hard bound on distinct client addresses.
export class HttpRateWindow {
  private readonly windows = new Map<string, { count: number; resetAt: number }>();
  constructor(private readonly limit: number, private readonly maxKeys = 4096,
    private readonly durationMs = 60_000) {}

  // Return 0 when allowed; otherwise return Retry-After seconds.
  consume(key: string, now = performance.now()): number {
    const current = this.windows.get(key);
    if (current && current.resetAt > now) {
      if (current.count < this.limit) { current.count++; return 0; }
      return Math.max(1, Math.ceil((current.resetAt - now) / 1000));
    }
    if (current) this.windows.delete(key);
    // All windows have the same duration and use a monotonic clock. Insertion
    // order is expiration order; pruning never scans a full live table.
    for (const [candidate, record] of this.windows) {
      if (record.resetAt > now) break;
      this.windows.delete(candidate);
    }
    if (this.windows.size >= this.maxKeys) {
      const oldest = this.windows.values().next().value!;
      return Math.max(1, Math.ceil((oldest.resetAt - now) / 1000));
    }
    this.windows.set(key, { count: 1, resetAt: now + this.durationMs });
    return 0;
  }
}
