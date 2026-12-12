// Spend ledger shared by the tier-ladder runner and judge: every paid call adds
// its cost, and no call starts once the total reaches the cap (spec: $60).
import fs from 'node:fs';
import path from 'node:path';

export class SpendCapError extends Error {
  constructor(total: number, cap: number) {
    super(`spend cap reached: $${total.toFixed(2)} of $${cap.toFixed(2)}`);
    this.name = 'SpendCapError';
  }
}

interface Entry {
  at: string;
  label: string;
  usd: number;
}

export class Ledger {
  private entries: Entry[] = [];

  constructor(
    private readonly file: string,
    private readonly capUsd = 60,
    /** Other ledgers (e.g. the judge's next to the runner's) counted against the same cap. */
    private readonly siblings: string[] = []
  ) {
    this.reload();
  }

  /** The runner and the judge may run at once: always start from what's on disk. */
  private reload(): void {
    if (fs.existsSync(this.file)) this.entries = JSON.parse(fs.readFileSync(this.file, 'utf8')).entries ?? [];
  }

  add(label: string, usd: number): void {
    if (!usd) return;
    this.reload();
    this.entries.push({ at: new Date().toISOString(), label, usd });
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    fs.writeFileSync(this.file, JSON.stringify({ total: this.total, entries: this.entries }, null, 1));
  }

  get total(): number {
    return this.entries.reduce((a, e) => a + e.usd, 0);
  }

  /** Spend so far per label prefix (the part before the first ':'). */
  byLabel(): Record<string, number> {
    const out: Record<string, number> = {};
    for (const e of this.entries) {
      const k = e.label.split(':')[0];
      out[k] = (out[k] ?? 0) + e.usd;
    }
    return out;
  }

  /** This ledger plus its siblings, as on disk now. */
  get grandTotal(): number {
    this.reload();
    const others = this.siblings
      .filter(f => fs.existsSync(f))
      .reduce((a, f) => a + ((JSON.parse(fs.readFileSync(f, 'utf8')).entries ?? []) as Entry[]).reduce((b, e) => b + e.usd, 0), 0);
    return this.total + others;
  }

  assertRoom(): void {
    const total = this.grandTotal;
    if (total >= this.capUsd) throw new SpendCapError(total, this.capUsd);
  }
}
