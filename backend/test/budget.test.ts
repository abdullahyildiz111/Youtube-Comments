import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { Allowance } from '../src/allowance.js';
import { AccountBudgets, MonthlyBudget, reserveInAll, type SpendStore } from '../src/budget.js';
import { AiError } from '../src/errors.js';
import { UsageCounter } from '../src/limits.js';
import { PLANS, isSoldPlan, monthKey, nextMonth, videoCode } from '../src/plans.js';

const overBudget = (error: unknown) => error instanceof AiError && error.code === 'MONTHLY_BUDGET';

describe('plans', () => {
  it('have the videos, prices and exports that are on the website', () => {
    const plans = Object.entries(PLANS).map(([id, { price, videos, canExport }]) => [id, price, videos, canExport]);
    assert.deepEqual(plans, [
      ['free', 0, 5, false],
      ['starter', 5, 300, false],
      ['pro', 15, 3_000, true],
      ['unlimited', 75, null, true],
      ['legacy', 7.99, 3_000, true],
    ]);
    assert.deepEqual(['starter', 'pro', 'unlimited'].map(isSoldPlan), [true, true, true]);
    assert.deepEqual(['free', 'legacy', 'toString', '', null].map(isSoldPlan), Array(5).fill(false));
  });

  it('count a video by a code that is the same only for the same person, month and video', () => {
    const code = videoCode('ada', '2027-01', 'dQw4w9WgXcQ');
    assert.equal(code, videoCode('ada', '2027-01', 'dQw4w9WgXcQ'));
    assert.match(code, /^[\w-]{12}$/);
    const others = [
      videoCode('bob', '2027-01', 'dQw4w9WgXcQ'),
      videoCode('ada', '2027-02', 'dQw4w9WgXcQ'),
      videoCode('ada', '2027-01', 'dQw4w9WgXcR'),
    ];
    assert.equal(new Set([code, ...others]).size, 4);
  });

  it('starts again on the first of the month, also after December', () => {
    const newYearsEve = Date.UTC(2026, 11, 31, 23, 59);
    assert.equal(monthKey(newYearsEve), '2026-12');
    assert.equal(nextMonth(newYearsEve), '2027-01-01T00:00:00.000Z');
  });
});

describe('monthly budget', () => {
  /** What most requests do: one call that may cost all that was set aside. */
  const reserveCall = async (budget: MonthlyBudget, ceiling: number) => {
    const reservation = await budget.reserve(ceiling);
    const settle = await reservation.take(ceiling);
    return (microUsd?: number) => {
      settle(microUsd);
      reservation.release();
    };
  };

  it('stops before the limit is passed, counting calls still running', async () => {
    const budget = new MonthlyBudget(30_000);
    const first = await reserveCall(budget, 10_000);
    await budget.reserve(20_000);
    await assert.rejects(budget.reserve(1), overBudget);

    // The first call turned out to be cheap, but not free.
    first(1);
    await assert.rejects(budget.reserve(10_000), overBudget);
    await budget.reserve(9_999);
  });

  it('charges nothing for a refused call and the full reservation for an unknown one', async () => {
    const budget = new MonthlyBudget(10_000);
    (await reserveCall(budget, 10_000))(0);
    (await reserveCall(budget, 10_000))();
    await assert.rejects(budget.reserve(1), overBudget);
  });

  it('covers many calls with one reservation', async () => {
    const budget = new MonthlyBudget(100);
    const reservation = await budget.reserve(60);
    const settles = await Promise.all([20, 20, 20].map((ceiling) => reservation.take(ceiling)));
    settles[0]!(5);
    settles[1]!();
    // 15 were left over from the first call, so a repeated one only needs 5 more.
    settles.push(await reservation.take(20));
    await assert.rejects(budget.reserve(36), overBudget);
    const other = await budget.reserve(35);
    await assert.rejects(reservation.take(1), overBudget);
    other.release();
    settles[2]!(1);
    settles[3]!(1);
    reservation.release();
    // 5 + 20 + 1 + 1 are spent.
    await assert.rejects(budget.reserve(74), overBudget);
    await budget.reserve(73);
  });

  it('knows whether a part of the limit would be passed', async () => {
    const budget = new MonthlyBudget(100);
    assert.equal(await budget.isBelow(0.5, 49), true);
    assert.equal(await budget.isBelow(0.5, 50), false);
    await budget.reserve(20);
    assert.equal(await budget.isBelow(0.5, 30), false);
  });

  it('refuses nobody without a limit, and still adds up what was spent', async () => {
    const saved: number[] = [];
    const budget = new MonthlyBudget(Infinity, {
      load: async () => 5,
      save: async (_month, microUsd) => void saved.push(microUsd),
    });
    assert.equal(await budget.isBelow(0.5, 1e12), true);
    (await reserveCall(budget, 1e12))(1e11);
    (await reserveCall(budget, 1e12))(1);
    assert.equal(await budget.isBelow(0.5, 1e12), true);
    await sleep(10);
    assert.equal(saved.at(-1), 1e11 + 6);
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
    const calls = await Promise.all([reserveCall(budget, 10_000), reserveCall(budget, 10_000)]);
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

const isError = (code: string) => (error: unknown) =>
  error instanceof AiError && error.code === code;

describe('account budgets', () => {
  /** Keeps what every account has cost, like the database does. */
  const memory = () => {
    const spent = new Map<string, number>();
    const budgets = (limit: number) => {
      const all = new AccountBudgets((id) => ({
        load: async (month) => spent.get(`${id} ${month}`) ?? 0,
        save: async (month, microUsd) => void spent.set(`${id} ${month}`, microUsd),
      }));
      return { of: (id: string, own = limit) => all.of(id, own) };
    };
    return { spent, budgets };
  };

  it('limit each account by itself, also after a restart', async () => {
    const { spent, budgets } = memory();
    const before = budgets(100);
    const reservation = await before.of('ada').reserve(60);
    await assert.rejects(before.of('ada').reserve(41), isError('ACCOUNT_BUDGET'));
    await before.of('grace').reserve(100);
    (await reservation.take(60))(50);
    reservation.release();
    await sleep(10);
    assert.deepEqual([...spent], [[`ada ${monthKey()}`, 50]]);

    const after = budgets(100);
    await assert.rejects(after.of('ada').reserve(51), isError('ACCOUNT_BUDGET'));
    await after.of('ada').reserve(50);
  });

  it('follow the plan of the person, and keep what was spent', async () => {
    const all = memory().budgets(100);
    const reservation = await all.of('ada').reserve(100);
    (await reservation.take(100))(90);
    reservation.release();
    await assert.rejects(all.of('ada').reserve(20), isError('ACCOUNT_BUDGET'));
    await all.of('ada', 300).reserve(210);
    await assert.rejects(all.of('ada', 100).reserve(1), isError('ACCOUNT_BUDGET'));
  });

  it('are filled together with the budget of the service, or not at all', async () => {
    const account = memory().budgets(100).of('ada');
    const service = new MonthlyBudget(70);
    await assert.rejects(reserveInAll([account, service], 80), isError('MONTHLY_BUDGET'));
    await assert.rejects(reserveInAll([account, service], 101), isError('ACCOUNT_BUDGET'));

    // Nothing was kept. What a call did cost counts in both, and the rest comes back.
    const reservation = await reserveInAll([account, service], 70);
    (await reservation.take(30))(10);
    // 60 are left of the reservation, and the service has no more than that.
    await assert.rejects(reservation.take(61), isError('MONTHLY_BUDGET'));
    (await reservation.take(60))(5);
    reservation.release();
    await assert.rejects(account.reserve(86), isError('ACCOUNT_BUDGET'));
    (await account.reserve(85)).release();
    await assert.rejects(service.reserve(56), isError('MONTHLY_BUDGET'));
    (await service.reserve(55)).release();
  });

  it('stop work that needs more than was set aside for it', async () => {
    const accountBudget = memory().budgets(25).of('ada');
    const sources = { budget: new MonthlyBudget(Infinity), dailyCalls: new UsageCounter(Infinity), accountBudget };
    await assert.rejects(Allowance.open(sources, { calls: 1, ceiling: 26 }), isError('ACCOUNT_BUDGET'));
    const allowance = await Allowance.open(sources, { calls: 1, ceiling: 10 });
    (await allowance.startCall(10))();
    (await allowance.startCall(10))();
    await assert.rejects(allowance.startCall(10), isError('ACCOUNT_BUDGET'));
    allowance.close();
    (await accountBudget.reserve(5)).release();
  });
});

describe('allowance', () => {
  it('takes everything at the start, and gives back what was not used', async () => {
    const budget = new MonthlyBudget(100);
    const dailyCalls = new UsageCounter(10);
    const allowance = await Allowance.open({ budget, dailyCalls }, { calls: 8, ceiling: 80 });
    assert.equal(dailyCalls.take('all', 3), false);
    await assert.rejects(budget.reserve(21), isError('MONTHLY_BUDGET'));
    (await allowance.startCall(10))(4);
    allowance.close();
    assert.equal(dailyCalls.take('all', 9), true);
    await budget.reserve(96);
  });

  it('asks for more when calls are repeated, until there is no more', async () => {
    const budget = new MonthlyBudget(100);
    const dailyCalls = new UsageCounter(2);
    const allowance = await Allowance.open({ budget, dailyCalls }, { calls: 1, ceiling: 10 });
    (await allowance.startCall(10))();
    (await allowance.startCall(10))();
    await assert.rejects(allowance.startCall(10), isError('DAILY_LIMIT'));
    allowance.close();
    await budget.reserve(80);
  });

  it('refuses at once what is too much, without keeping anything', async () => {
    const budget = new MonthlyBudget(100);
    const dailyCalls = new UsageCounter(5);
    const sources = { budget, dailyCalls };
    await assert.rejects(Allowance.open(sources, { calls: 1, ceiling: 101 }), isError('MONTHLY_BUDGET'));
    await assert.rejects(Allowance.open(sources, { calls: 6, ceiling: 1 }), isError('DAILY_LIMIT'));
    await Allowance.open(sources, { calls: 5, ceiling: 100 });
  });
});
