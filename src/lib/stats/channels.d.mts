export type ChannelMoney = { key: string; label: string; /** „przyniósł Ci”; puste, gdy nie wiadomo, skąd klient przyszedł. */ brought: string; visits: number; revenueGr: number; known: boolean };
export function moneyByChannel(rows: Array<{ channel: string; visits: number | string; revenue_gr: number | string }> | null | undefined): ChannelMoney[];
