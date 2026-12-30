import { reserveInAll, type MonthlyBudget, type Reservation } from './budget.js';
import { AiError } from './errors.js';
import type { UsageCounter } from './limits.js';

/** What a piece of work may use at most. */
export interface Estimate {
  calls: number;
  /** In millionths of a dollar. */
  ceiling: number;
}

export interface AllowanceSources {
  /** What the whole service may spend. */
  budget: MonthlyBudget;
  /** What the person who asked may cost, if their plan has a limit for that. */
  accountBudget?: MonthlyBudget;
  dailyCalls: UsageCounter;
  /** The owner's account: costs are still counted, but no limit stops it. */
  unlimited?: boolean;
}

/**
 * The AI calls and the money for one summary or question. All of it is set
 * aside before the first call, so a long thread is refused at once instead of
 * running out after most of it was paid for. Only repeated calls ask for more.
 */
export class Allowance {
  private constructor(
    private readonly dailyCalls: UsageCounter,
    private readonly money: Reservation,
    private calls: number,
    private readonly unlimited = false,
  ) {}

  static async open(
    { budget, accountBudget, dailyCalls, unlimited = false }: AllowanceSources,
    { calls, ceiling }: Estimate,
  ): Promise<Allowance> {
    const money = await reserveInAll(
      accountBudget ? [accountBudget, budget] : [budget],
      ceiling,
      unlimited,
    );
    if (unlimited) dailyCalls.takeUnlimited('all', calls);
    else if (!dailyCalls.take('all', calls)) {
      money.release();
      throw dailyLimit();
    }
    return new Allowance(dailyCalls, money, calls, unlimited);
  }

  /** Returns the function to pass what the call did cost to. */
  async startCall(ceiling: number): Promise<(microUsd?: number) => void> {
    const settle = await this.money.take(ceiling);
    if (this.calls > 0) this.calls -= 1;
    else if (this.unlimited) this.dailyCalls.takeUnlimited('all');
    else if (!this.dailyCalls.take('all')) {
      settle(0);
      throw dailyLimit();
    }
    return settle;
  }

  close(): void {
    this.dailyCalls.refund('all', this.calls);
    this.calls = 0;
    this.money.release();
  }
}

function dailyLimit(): AiError {
  console.error('DAILY_AI_CALL_LIMIT reached. No more AI calls until midnight UTC.');
  return new AiError('DAILY_LIMIT');
}
