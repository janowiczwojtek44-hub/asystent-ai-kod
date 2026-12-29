/** Kwadratowa tablica punktów; true = ciemny. Najwyżej około 210 znaków. */
export declare function qrCode(text: string): boolean[][];
export declare function errorCorrection(data: number[], degree: number): number[];
export declare function qrPath(text: string): { size: number; path: string };
