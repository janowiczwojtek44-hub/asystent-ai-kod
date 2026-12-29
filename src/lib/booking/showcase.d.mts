import type { OfferPhoto } from "@/lib/booking/types";
export declare function featureLine(features: string[], limit?: number): string;
export declare function factLine(parts: (string | null | undefined | false)[]): string;
export declare function ownFeature(text: string): string;
export declare const MAX_FEATURES: number;
export declare function splitFeatures(text: string): string[];
export declare function rememberedFeatures(items: Array<{ features?: string[] }>, ready: string[]): string[];
export declare function hasDetails(item: { description: string; features: string[]; photos: OfferPhoto[]; units?: unknown[] }): boolean;
export declare function photoSet(photo: OfferPhoto): { src: string; srcSet: string | undefined };
