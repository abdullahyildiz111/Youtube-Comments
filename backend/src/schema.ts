import type { PocketBase } from './pocketbase.js';

interface UsersCollection {
  id: string;
  createRule: string | null;
  listRule: string | null;
  viewRule: string | null;
  updateRule: string | null;
  deleteRule: string | null;
  passwordAuth?: { enabled?: boolean };
  authAlert?: { enabled?: boolean };
}

// Null means superusers only, so only this service can touch the records.
const PRIVATE = {
  listRule: null,
  viewRule: null,
  createRule: null,
  updateRule: null,
  deleteRule: null,
};

const TIMESTAMPS = [
  { name: 'created', type: 'autodate', onCreate: true },
  { name: 'updated', type: 'autodate', onCreate: true, onUpdate: true },
];

// PocketBase lets anyone make an account in a new `users` collection, and lets
// people edit their own record. Accounts here come from Google sign-in alone.
const USERS_SETTINGS = {
  ...PRIVATE,
  createRule: '@request.context = "oauth2"',
  passwordAuth: { enabled: false },
  // These emails name the device that signed in, which is always this service.
  authAlert: { enabled: false },
};

function usersAreLocked(users: UsersCollection): boolean {
  return (
    users.createRule === USERS_SETTINGS.createRule &&
    users.listRule === null &&
    users.viewRule === null &&
    users.updateRule === null &&
    users.deleteRule === null &&
    users.passwordAuth?.enabled !== true &&
    users.authAlert?.enabled !== true
  );
}

/** Creates the missing collections and closes the open defaults. Safe to repeat. */
export async function prepareDatabase(pocketBase: PocketBase): Promise<void> {
  const users = await pocketBase.request<UsersCollection>('GET', 'collections/users');
  if (!usersAreLocked(users)) {
    await pocketBase.request('PATCH', 'collections/users', USERS_SETTINGS);
  }

  const user = {
    name: 'user',
    type: 'relation',
    collectionId: users.id,
    maxSelect: 1,
    required: true,
    cascadeDelete: true,
  };
  const collections = [
    {
      name: 'subscriptions',
      fields: [
        user,
        { name: 'paid_until', type: 'date', required: true },
        { name: 'provider', type: 'text' },
        { name: 'provider_id', type: 'text' },
        ...TIMESTAMPS,
      ],
      indexes: ['CREATE UNIQUE INDEX idx_subscriptions_user ON subscriptions (user)'],
    },
    {
      name: 'ai_usage',
      fields: [
        user,
        { name: 'month', type: 'text', required: true },
        { name: 'summaries', type: 'number', onlyInt: true, min: 0 },
        { name: 'questions', type: 'number', onlyInt: true, min: 0 },
        ...TIMESTAMPS,
      ],
      indexes: ['CREATE UNIQUE INDEX idx_ai_usage_user_month ON ai_usage (user, month)'],
    },
    {
      name: 'ai_spend',
      fields: [
        { name: 'month', type: 'text', required: true },
        // Millionths of a US dollar.
        { name: 'micro_usd', type: 'number', onlyInt: true, min: 0 },
        ...TIMESTAMPS,
      ],
      indexes: ['CREATE UNIQUE INDEX idx_ai_spend_month ON ai_spend (month)'],
    },
  ];

  for (const collection of collections) {
    if (await pocketBase.find(`collections/${collection.name}`)) continue;
    await pocketBase.request('POST', 'collections', { type: 'base', ...PRIVATE, ...collection });
  }
}
