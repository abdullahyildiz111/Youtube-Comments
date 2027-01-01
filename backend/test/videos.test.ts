import assert from 'node:assert/strict';
import { after, afterEach, before, beforeEach, describe, it } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { recordId, type AccountStatus } from '../src/accounts.js';
import { readConfig, type AppConfig } from '../src/config.js';
import { monthKey, videoCode, type PlanId } from '../src/plans.js';
import { DAY, FakePocketBase, FakePolar, fromNow } from './fakes.js';
import { FakeAi, post, refuse } from './helpers.js';

const ADA = 'ada000000000000';
const comments = [{ text: 'Nice', isReply: false }];

interface Reply {
  status: number;
  body: { error?: string; code?: string; summary?: string; answer?: string; account: AccountStatus };
}

describe('videos a month', () => {
  const ai = new FakeAi();
  const pb = new FakePocketBase();
  const polar = new FakePolar();

  before(() => Promise.all([ai.listen(), pb.listen(), polar.listen()]));
  after(() => {
    ai.close();
    pb.close();
    polar.close();
  });
  afterEach(() => ai.reset());
  beforeEach(() => {
    pb.reset();
    polar.reset();
    pb.add(ADA, 'ada@example.com');
  });

  async function api(overrides: Partial<AppConfig> = {}) {
    const url = await ai.startApi({ pocketBaseUrl: pb.url, pocketBaseToken: 'service', ...overrides });
    const headers = { Authorization: `Bearer ${ADA}` };
    const send = async (path: string, body: object): Promise<Reply> => {
      const response = await post(`${url}${path}`, body, headers);
      return { status: response.status, body: (await response.json()) as Reply['body'] };
    };
    const thread = (video: number) => ({ videoId: `video-${video}`, videoTitle: 'Test', comments });
    return {
      summarize: (video: number) => send('/summarize', thread(video)),
      ask: (video: number) => send('/chat', { ...thread(video), question: 'Is it good?' }),
      account: async () => {
        const response = await fetch(`${url}/account`, { headers });
        return ((await response.json()) as Reply['body']).account;
      },
    };
  }

  const usageId = recordId(ADA, monthKey());
  const usage = () => pb.table('ai_usage').get(usageId);
  const give = (plan: PlanId) =>
    pb.table('subscriptions').set('plan', { id: 'plan', user: ADA, plan, paid_until: fromNow(DAY) });
  /** As if this many videos had been summarized, none of them in these tests. */
  const use = (count: number, month = monthKey()) =>
    pb.table('ai_usage').set(recordId(ADA, month), {
      id: recordId(ADA, month),
      user: ADA,
      month,
      videos: Array.from({ length: count }, (_, index) => videoCode(ADA, month, `other-${index}`)),
    });

  it('are 5 for everyone who is signed in, and each counts once', async () => {
    const { summarize, account } = await api();
    for (let video = 1; video <= 5; video += 1) {
      const first = await summarize(video);
      assert.equal(first.status, 200);
      assert.equal(first.body.account.videosUsed, video);
      // Again, for new comments or in another language.
      assert.equal((await summarize(video)).body.account.videosUsed, video);
    }
    const refused = await summarize(6);
    assert.equal(refused.status, 402);
    assert.equal(refused.body.code, 'PLAN_LIMIT');
    assert.equal(refused.body.error, 'You have used all your videos for this month.');
    assert.equal(refused.body.account.videosUsed, 5);
    assert.equal((await summarize(3)).status, 200, 'this one is counted already');
    assert.equal((await account()).videosUsed, 5);
  });

  it('are counted right when requests arrive together', async () => {
    const { summarize, account } = await api();
    const same = await Promise.all(Array.from({ length: 4 }, () => summarize(1)));
    assert.deepEqual(same.map(({ status }) => status), [200, 200, 200, 200]);
    assert.equal((await account()).videosUsed, 1);
    const many = await Promise.all(Array.from({ length: 8 }, (_, index) => summarize(index + 2)));
    assert.equal(many.filter(({ status }) => status === 200).length, 4);
    assert.equal((await account()).videosUsed, 5);
  });

  it('do not say which videos they were', async () => {
    const { summarize } = await api();
    await summarize(1);
    assert.deepEqual(usage()!.videos, [videoCode(ADA, monthKey(), 'video-1')]);
    assert.doesNotMatch(JSON.stringify([...pb.table('ai_usage').values()]), /video-1/);
  });

  it('are not used up by questions', async () => {
    const { summarize, ask, account } = await api();
    for (let time = 0; time < 8; time += 1) assert.equal((await ask(1)).status, 200);
    assert.equal((await account()).videosUsed, 0);
    assert.equal(usage()?.videos, undefined);

    for (let video = 1; video <= 5; video += 1) await summarize(video);
    assert.equal((await ask(5)).status, 200, 'about a video they summarized');
    const refused = await ask(6);
    assert.equal(refused.status, 402, 'a question is no way around the limit');
    assert.equal(refused.body.code, 'PLAN_LIMIT');
    assert.equal((await account()).videosUsed, 5);
  });

  it('are given back when the AI fails, unless they had a summary before', async () => {
    const { summarize, account } = await api();
    ai.respond = () => refuse(400, '{}');
    assert.equal((await summarize(1)).status, 502);
    assert.equal((await account()).videosUsed, 0);
    ai.respond = new FakeAi().respond;
    await summarize(1);
    ai.respond = () => refuse(400, '{}');
    assert.equal((await summarize(1)).status, 502);
    assert.equal((await account()).videosUsed, 1);
  });

  it('start again every month', async () => {
    const { account, summarize } = await api();
    use(5, '2020-01');
    assert.equal((await account()).videosUsed, 0);
    assert.equal((await summarize(1)).body.account.videosUsed, 1);
  });

  it('begin at zero for months that were counted in another way', async () => {
    const { account, summarize } = await api();
    pb.table('ai_usage').set(usageId, { id: usageId, user: ADA, summaries: 3, questions: 5, videos: null });
    assert.equal((await account()).videosUsed, 0);
    assert.equal((await summarize(1)).status, 200);
  });

  it('are as many as the plan has, and the export comes with Pro', async () => {
    const { summarize, account } = await api();
    for (const [plan, limit, canExport] of [
      ['starter', 300, false],
      ['pro', 3_000, true],
      ['legacy', 3_000, true],
    ] as const) {
      give(plan);
      use(limit - 1);
      const last = await summarize(1);
      assert.equal(last.status, 200, plan);
      assert.deepEqual([last.body.account.videosUsed, last.body.account.videoLimit], [limit, limit]);
      assert.equal((await summarize(2)).status, 402, plan);
      assert.equal((await account()).canExport, canExport, plan);
    }
    give('unlimited');
    use(9_000);
    const more = await summarize(1);
    assert.equal(more.status, 200);
    assert.deepEqual([more.body.account.videosUsed, more.body.account.videoLimit], [9_001, null]);
  });

  it('come with everything the extension shows about the account', async () => {
    const { account } = await api(polar.settings);
    use(2);
    const { resetsAt, ...free } = await account();
    assert.ok(Date.parse(resetsAt) > Date.now());
    assert.deepEqual(free, {
      email: 'ada@example.com',
      planId: 'free',
      planName: 'Free',
      videosUsed: 2,
      videoLimit: 5,
      canExport: false,
      plan: 'free',
      billing: 'buy',
      // Earlier versions of the extension read these.
      used: { summaries: 2, questions: 0 },
      limits: { total: 5 },
      paidActions: 3_000,
    });
    give('unlimited');
    const paid = await account();
    assert.deepEqual(
      [paid.planId, paid.planName, paid.plan, paid.videoLimit, paid.canExport, paid.unlimited, paid.limits],
      ['unlimited', 'Unlimited', 'paid', null, true, true, {}],
    );
  });

  it('stop at what the AI may cost on that plan, without telling the amount', async () => {
    const planAiUsd = { ...readConfig({}).planAiUsd, free: 1e-6, unlimited: 1e-6 };
    const { summarize, ask, account } = await api({ planAiUsd });
    for (const plan of ['free', 'unlimited'] as const) {
      give(plan);
      if (plan === 'free') pb.table('subscriptions').clear();
      for (const refused of [await summarize(1), await ask(1)]) {
        assert.equal(refused.status, 402, plan);
        assert.equal(refused.body.code, 'FAIR_USE');
        assert.equal(
          refused.body.error,
          'You have reached the fair-use limit of your plan for this month. It resets next month.',
        );
      }
      assert.equal((await account()).videosUsed, 0, 'nothing was counted');
    }
    // A bigger plan helps at once.
    give('pro');
    assert.equal((await summarize(1)).status, 200);
    await sleep(30);
    assert.ok(usage()!.micro_usd > 0);
  });
});
