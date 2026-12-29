import type { Conversation, ConversationRow } from "./conversation.mjs";
import type { TodayItem } from "../today/plan.mjs";

export type ReviewedRow = ConversationRow & { in_review?: boolean; needs_reply?: boolean | null };
export type ReviewCounts = { status: string; people: number; waiting: number; listed: number };
export type ReviewGroups<Row> = { waiting: Conversation<Row>[]; quiet: Conversation<Row>[]; ads: Conversation<Row>[]; handled: Conversation<Row>[] };
export function isUnfinished(review: { status: string }): boolean;
export function reviewConversations<Row extends ReviewedRow>(rows: Row[] | null | undefined): ReviewGroups<Row>;
export function reviewNumbers<Row extends ReviewedRow>(reviews: ReviewCounts[], groups: ReviewGroups<Row>): { waiting: number; people: number; beyond: number };
export function onePerPerson<Row extends ReviewedRow>(talks: Conversation<Row>[]): Conversation<Row>[];
export function longestWaiting<Row extends ReviewedRow>(talks: Conversation<Row>[]): Conversation<Row> | null;
export function waitsSince<Row extends ReviewedRow>(talk: Conversation<Row> | null | undefined): string | null;
export function waitingWords(count: number): string;
export function wroteSentence(count: number, days: number): string;
export function mailMatter(input: { reviews?: ReviewCounts[]; mailboxes?: number; rows?: ReviewedRow[] }): (TodayItem & { rank: number }) | null;
