export declare const MAX_PHOTOS: number;
export declare const PHOTO_SIZES: Record<"large" | "small", { side: number; bytes: number; quality: number }>;
export declare function photoFile(file: string): { id: string; small: boolean } | null;
export declare function photoHref(id: string, small?: boolean): string;
export declare function photoPath(organizationId: string, id: string, small?: boolean): string;
export declare function photoPaths(organizationId: string, ids: string[]): string[];
export declare function jpegSize(bytes: Uint8Array): { width: number; height: number } | null;
export declare function fitInto(width: number, height: number, side: number): { width: number; height: number };
