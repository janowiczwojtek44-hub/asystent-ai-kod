export type ImportedClient = { name: string; phone: string; email: string; notes: string };
export declare function parseClients(input: unknown): { rows: ImportedClient[]; duplicates: number; skipped: number };
