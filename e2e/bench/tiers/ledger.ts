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
    private readonly capUsd = 60
  ) {
    if (fs.existsSync(file)) this.entries = JSON.parse(fs.readFileSync(file, 'utf8')).entries ?? [];
  }

  add(label: string, usd: number): void {
    if (!usd) return;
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

  assertRoom(): void {
    if (this.total >= this.capUsd) throw new SpendCapError(this.total, this.capUsd);
  }
}
