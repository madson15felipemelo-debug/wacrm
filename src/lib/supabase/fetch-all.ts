export interface FetchAllOptions {
  /** Rows per Supabase PostgREST page (default 1000 — PostgREST max-rows ceiling). */
  pageSize?: number
  /** Safety ceiling to guard against runaway loops (default 50_000). */
  maxRows?: number
}

/**
 * Fetches every matching row from a Supabase PostgREST query by paging with
 * `.range(from, to)` until a page returns fewer than `pageSize` rows.
 *
 * Supabase PostgREST caps any single `.select()` at 1000 rows by default
 * regardless of `.limit(...)`. Always include a deterministic `.order(...)`
 * inside `buildPage` (ideally with `id` as tie-breaker) so rows cannot drift
 * across page boundaries.
 */
export async function fetchAllRows<T = any>(
  buildPage: (
    from: number,
    to: number,
  ) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>,
  options: FetchAllOptions = {},
): Promise<{ data: T[]; error: { message: string } | null }> {
  const pageSize = Math.max(1, options.pageSize ?? 1000)
  const maxRows = Math.max(pageSize, options.maxRows ?? 50_000)
  const all: T[] = []
  let from = 0

  while (from < maxRows) {
    const to = Math.min(from + pageSize - 1, maxRows - 1)
    const { data, error } = await buildPage(from, to)
    if (error) {
      return { data: all, error }
    }
    const batch = data ?? []
    all.push(...batch)
    if (batch.length < pageSize) {
      break
    }
    from += pageSize
  }

  return { data: all, error: null }
}
