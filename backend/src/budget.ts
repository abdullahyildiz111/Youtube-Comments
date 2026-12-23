import { recordId, saveRecord } from './accounts.js';
import { AiError } from './errors.js';
import { monthKey } from './plans.js';
import type { PocketBase } from './pocketbase.js';

// More than a full-size request costs (about 11,000), so calls already running
// cannot carry the month past its limit.
export const RESERVED_MICRO_USD = 20_000;

export interface SpendStore {
  load(month: string): Promise<number>;
  save(month: string, microUsd: number): Promise<void>;
}

/** Stops AI calls once a calendar month (UTC) has cost the set amount. */
export class MonthlyBudget {
  private month = '';
  private spent = 0;
  private reserved = 0;
  private loading: Promise<void> | null = null;
  private saving: Promise<void> = Promise.resolve();

  /** Without a store the month is kept in memory, and a restart forgets it. */
  constructor(
    private readonly limitMicroUsd: number,
    private readonly store?: SpendStore,
  ) {}

  /**
   * Sets money aside for one call. Pass what the call cost to the function it
   * returns, or nothing if that is unknown, which counts the whole reservation.
   */
  async reserve(): Promise<(microUsd?: number) => void> {
    await this.openMonth();
    if (this.spent + this.reserved + RESERVED_MICRO_USD > this.limitMicroUsd) {
      console.error('MONTHLY_AI_BUDGET_USD reached. No more AI calls until next month.');
      throw new AiError('MONTHLY_BUDGET');
    }
    this.reserved += RESERVED_MICRO_USD;

    return (microUsd = RESERVED_MICRO_USD) => {
      this.reserved -= RESERVED_MICRO_USD;
      if (microUsd <= 0) return;
      this.spent += Math.ceil(microUsd);
      this.save();
    };
  }

  private async openMonth(): Promise<void> {
    const month = monthKey();
    if (month === this.month) return;
    this.loading ??= (async () => {
      const spent = (await this.store?.load(month)) ?? 0;
      this.month = month;
      this.spent = spent;
    })().finally(() => {
      this.loading = null;
    });
    await this.loading;
  }

  private save(): void {
    const { store, month } = this;
    if (!store) return;
    // Each write carries the newest total, so a failed one is made good by the next.
    this.saving = this.saving
      .then(() => (month === this.month ? store.save(month, this.spent) : undefined))
      .catch((error: unknown) => console.error('The AI spend could not be saved', error));
  }
}

export function pocketBaseSpendStore(pocketBase: PocketBase): SpendStore {
  return {
    async load(month) {
      const record = await pocketBase.find<{ micro_usd?: number }>(
        `collections/ai_spend/records/${recordId('spend', month)}`,
      );
      return record?.micro_usd ?? 0;
    },
    save: (month, microUsd) =>
      saveRecord(
        pocketBase,
        'ai_spend',
        recordId('spend', month),
        { micro_usd: microUsd },
        { month },
      ),
  };
}
