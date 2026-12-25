export declare function senderAddress(sender: unknown): string;
export declare function isAutomatedSender(sender: unknown): boolean;
export declare function isNoiseCase(item: { category_keys?: string[] | null; sender?: string | null } | null | undefined): boolean;
export declare const APP_NOTICE: string;
export declare function isAppNotification(body: unknown): boolean;
export declare function clientSender(message: { from: string; replyTo?: string; own: string; bulk?: boolean }): string;
