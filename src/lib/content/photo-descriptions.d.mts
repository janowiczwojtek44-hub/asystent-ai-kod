export declare const PHOTOS_AT_ONCE: number;
export declare const PHOTO_DESCRIPTION_RULES: string;
export declare function photoSchema(count: number): Record<string, unknown>;
export declare function readPhotoDescriptions(answer: string | null | undefined, count: number): string[] | null;
