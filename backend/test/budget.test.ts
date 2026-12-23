import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { MonthlyBudget, type SpendStore } from '../src/budget.js';
import { AiError } from '../src/errors.js';
import { isAllowed, monthKey, nextMonth } from '../src/plans.js';

const overBudget = (error: unknown) => error instanceof AiError && error.code === 'MONTHLY_BUDGET';

describe('plans', () => {
  it('limits summaries and questions separately on the free plan', () => {
    assert.equal(isAllowed('free', { summaries: 2, questions: 5 }, 'summary'), true);
    assert.equal(isAllowed('free', { summaries: 3, questions: 0 }, 'summary'), false);
    assert.equal(isAllowed('free', { summaries: 3, questions: 4 }, 'question'), true);
    assert.equal(isAllowed('free', { summaries: 0, questions: 5 }, 'question'), false);
  });

  it('limits both together on the paid plan', () => {
    assert.equal(isAllowed('paid', { summaries: 150, questions: 49 }, 'question'), true);
    assert.equal(isAllowed('paid', { summaries: 150, questions: 50 }, 'summary'), false);
  });

  it('starts again on the first of the month, also after December', () => {
    const newYearsEve = Date.UTC(2026, 11, 31, 23, 59);
    assert.equal(monthKey(newYearsEve), '2026-12');
    assert.equal(nextMonth(newYearsEve), '2027-01-01T00:00:00.000Z');
  });
});

describe('monthly budget', () => {
  it('stops before the limit is passed, counting calls still running', async () => {
    const budget = new MonthlyBudget(30_000);
    const first = await budget.reserve(10_000);
    await budget.reserve(20_000);
    await assert.rejects(budget.reserve(1), overBudget);

    // The first call turned out to be cheap, but not free.
    first(1);
    await assert.rejects(budget.reserve(10_000), overBudget);
    await budget.reserve(9_999);
  });

  it('charges nothing for a refused call and the full reservation for an unknown one', async () => {
    const budget = new MonthlyBudget(10_000);
    (await budget.reserve(10_000))(0);
    (await budget.reserve(10_000))();
    await assert.rejects(budget.reserve(1), overBudget);
  });

  it('continues from the saved amount, and saves the newest total', async () => {
    const saved: number[] = [];
    const store: SpendStore = {
      load: async () => 1_000,
      save: async (_month, microUsd) => {
        saved.push(microUsd);
      },
    };
    const budget = new MonthlyBudget(1_000_000, store);
    const calls = await Promise.all([budget.reserve(10_000), budget.reserve(10_000)]);
    for (const settle of calls) settle(250.2);
    await sleep(10);
    assert.equal(saved.at(-1), 1_502);
  });

  it('allows nothing when the budget is zero or the store cannot be read', async () => {
    await assert.rejects(new MonthlyBudget(0).reserve(1), overBudget);
    const store: SpendStore = {
      load: () => Promise.reject(new Error('down')),
      save: async () => undefined,
    };
    await assert.rejects(new MonthlyBudget(1_000_000, store).reserve(1), /down/);
  });
});
