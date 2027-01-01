import { recordId, saveRecord } from './accounts.js';
import { AiError } from './errors.js';
import { monthKey } from './plans.js';
import type { PocketBase } from './pocketbase.js';

export interface SpendStore {
  load(month: string): Promise<number>;
  save(month: string, microUsd: number): Promise<void>;
}

/** Money set aside for one summary or question, however many AI calls that takes. */
export interface Reservation {
  /**
   * Sets aside the most one call should cost. Pass what it did cost to the
   * function this returns, or nothing if that is unknown, which counts it all.
   * What a call leaves over is there for the next one.
   */
  take(ceiling: number): Promise<(microUsd?: number) => void>;
  /** Gives back the rest. Call it when no call is running any more. */
  release(): void;
}

const REACHED = {
  MONTHLY_BUDGET: 'MONTHLY_AI_BUDGET_USD reached. No more AI calls until next month.',
  ACCOUNT_BUDGET: 'An account reached the AI cost cap of its plan. It gets no more AI calls until next month.',
};

/** Stops AI calls once a calendar month (UTC) has cost the set amount. */
export class MonthlyBudget {
  private month = '';
  private spent = 0;
  private reserved = 0;
  private loading: Promise<void> | null = null;
  private saving: Promise<void> = Promise.resolve();

  /** Without a store the month is kept in memory, and a restart forgets it. */
  constructor(
    private limitMicroUsd: number,
    private readonly store?: SpendStore,
    private readonly errorCode: keyof typeof REACHED = 'MONTHLY_BUDGET',
  ) {}

  /**
   * Sets money aside, so that work already running cannot carry the month past
   * its limit. A call that needs more than is left adds to it, if there is room.
   */
  async reserve(ceiling: number, unlimited = false): Promise<Reservation> {
    await this.setAside(ceiling, unlimited);
    let free = ceiling;
    return {
      take: async (callCeiling) => {
        const missing = callCeiling - free;
        // Spoken for before waiting, or two calls could count on the same money.
        free = Math.max(0, free - callCeiling);
        if (missing > 0) {
          try {
            await this.setAside(missing, unlimited);
          } catch (error) {
            free += callCeiling - missing;
            throw error;
          }
        }
        return (microUsd = callCeiling) => {
          const covered = Math.min(microUsd, callCeiling);
          this.reserved -= covered;
          free += callCeiling - covered;
          if (microUsd <= 0) return;
          this.spent += Math.ceil(microUsd);
          this.save();
        };
      },
      release: () => {
        this.reserved -= free;
        free = 0;
      },
    };
  }

  /** A person's limit changes with their plan, and what they have cost stays. */
  setLimit(limitMicroUsd: number): void {
    this.limitMicroUsd = limitMicroUsd;
  }

  /** Whether the month would still be under this part of its limit after spending `extra`. */
  async isBelow(share: number, extra = 0): Promise<boolean> {
    await this.openMonth();
    return this.spent + this.reserved + extra < this.limitMicroUsd * share;
  }

  private async setAside(amount: number, unlimited = false): Promise<void> {
    await this.openMonth();
    if (!unlimited && this.spent + this.reserved + amount > this.limitMicroUsd) {
      console.error(REACHED[this.errorCode]);
      throw new AiError(this.errorCode);
    }
    this.reserved += amount;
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

/** A budget of its own for every account. */
export class AccountBudgets {
  // They stay in memory, which is little for each person who uses the AI.
  private readonly budgets = new Map<string, MonthlyBudget>();

  constructor(private readonly storeOf: (accountId: string) => SpendStore) {}

  /** `limitMicroUsd` is what the plan they have now allows. */
  of(accountId: string, limitMicroUsd: number): MonthlyBudget {
    let budget = this.budgets.get(accountId);
    if (budget) budget.setLimit(limitMicroUsd);
    else {
      budget = new MonthlyBudget(limitMicroUsd, this.storeOf(accountId), 'ACCOUNT_BUDGET');
      this.budgets.set(accountId, budget);
    }
    return budget;
  }
}

/** Sets the same money aside in every budget, or in none if one of them has too little left. */
export async function reserveInAll(
  budgets: MonthlyBudget[],
  ceiling: number,
  unlimited = false,
): Promise<Reservation> {
  const reservations = await allOrNone(
    budgets,
    (budget) => budget.reserve(ceiling, unlimited),
    (reservation) => reservation.release(),
  );
  return {
    take: async (callCeiling) => {
      const settles = await allOrNone(
        reservations,
        (reservation) => reservation.take(callCeiling),
        (settle) => settle(0),
      );
      return (microUsd) => {
        for (const settle of settles) settle(microUsd);
      };
    },
    release: () => {
      for (const reservation of reservations) reservation.release();
    },
  };
}

async function allOrNone<T, R>(
  items: T[],
  take: (item: T) => Promise<R>,
  undo: (taken: R) => void,
): Promise<R[]> {
  const taken: R[] = [];
  try {
    for (const item of items) taken.push(await take(item));
  } catch (error) {
    for (const result of taken) undo(result);
    throw error;
  }
  return taken;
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
