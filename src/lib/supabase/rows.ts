const PAGE = 1000, MAX_PAGES = 20;

/**
 * Baza oddaje najwyżej 1000 wierszy na zapytanie, nawet gdy prosimy o więcej. Dłuższe listy czytamy więc stronami.
 * Zapytanie musi mieć stałą kolejność (na końcu `id`), bo inaczej strony mogłyby zgubić albo powtórzyć wiersz.
 */
export async function everyRow<T>(page: (from: number, to: number) => PromiseLike<{ data: unknown[] | null; error: unknown }>): Promise<T[] | null> {
  const rows: T[] = [];
  for (let index = 0; index < MAX_PAGES; index++) {
    const { data, error } = await page(index * PAGE, (index + 1) * PAGE - 1);
    if (error) return null;
    rows.push(...(data || []) as T[]);
    if ((data || []).length < PAGE) break;
  }
  return rows;
}
