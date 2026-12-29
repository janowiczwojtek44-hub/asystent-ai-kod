type Base = { at: number; you: string; title: string };
export type StoryMoment =
  | Base & { kind: "message"; channel: string; client: string; reply: string; auto: boolean }
  | Base & { kind: "booking"; ticket: string[] }
  | Base & { kind: "plan" | "reminder" | "change" | "post" | "offer" | "card"; text: string };
export type Story = { key: string; chip: string; who: string; open: [number, number]; heading: string; lead: string; moments: StoryMoment[]; faq: Array<{ q: string; a: string }> };
export declare const STORIES: Story[];
export declare const STREET: string[];
export declare function streetFor(key: string): string[];
export declare function storyByKey(key: string): Story | null;
export declare const DAY_START: number;
export declare function axisPlace(minutes: number): number;
