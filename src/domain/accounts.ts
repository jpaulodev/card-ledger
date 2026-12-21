/** The four accounts every company has (SPEC A6). */
export const ACCOUNT_TYPES = ['available', 'pending', 'settlement', 'funding'] as const;

export type AccountType = (typeof ACCOUNT_TYPES)[number];

export type AccountBalances = Record<AccountType, number>;
