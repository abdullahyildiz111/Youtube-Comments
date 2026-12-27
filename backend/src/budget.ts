import { recordId, saveRecord } from './accounts.js';
import { AiError } from './errors.js';
import { monthKey } from './plans.js';
import type { PocketBase } from './pocketbase.js';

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
   * Sets aside the most a call should cost, so calls already running cannot
   * carry the month past its limit. Pass what it did cost to the function this
   * returns, or nothing if that is unknown, which counts the whole reservation.
   */
  async reserve(ceiling: number): Promise<(microUsd?: number) => void> {
    await this.openMonth();
    if (this.spent + this.reserved + ceiling > this.limitMicroUsd) {
      console.error('MONTHLY_AI_BUDGET_USD reached. No more AI calls until next month.');
      throw new AiError('MONTHLY_BUDGET');
    }
    this.reserved += ceiling;

    return (microUsd = ceiling) => {
      this.reserved -= ceiling;
      if (microUsd <= 0) return;
      this.spent += Math.ceil(microUsd);
      this.save();
    };
  }

  /** Whether less than this part of the month's money is gone. */
  async isBelow(share: number): Promise<boolean> {
    await this.openMonth();
    return this.spent + this.reserved < this.limitMicroUsd * share;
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
