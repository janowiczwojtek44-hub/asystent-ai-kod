export declare const LOGO_BUCKET: string;
export declare const MAX_LOGO_BYTES: number;
export declare const LOGO_SIDE: number;
export declare function logoFile(file: string): { name: string; type: "image/png" | "image/jpeg" } | null;
export declare function logoHref(path: string | null | undefined, link?: string | null): string;
export declare function imageKind(bytes: Uint8Array): "png" | "jpg" | null;
export declare function logoLayout(image: { data: Uint8ClampedArray | Uint8Array; width: number; height: number }): { box: { x: number; y: number; width: number; height: number }; background: string; square: boolean } | null;
