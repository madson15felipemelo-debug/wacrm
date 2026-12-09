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

export interface FetchByIdsOptions extends FetchAllOptions {
  /** Number of IDs per `.in(...)` chunk (default 200 to stay well under URL limits). */
  chunkSize?: number
  /** Max chunks fetched in parallel (default 4). */
  concurrency?: number
}

/**
 * Fetches all rows matching a set of IDs by splitting the ID list into safe
 * `.in(...)` chunks and paging each chunk past Supabase's 1000-row ceiling.
 *
 * Designed for million-row tables: instead of scanning an entire table (e.g.
 * all messages, deals, notes, or custom values), callers first fetch the rows
 * in the selected date window and then load related rows strictly for those IDs.
 */
export async function fetchByIdsInChunks<T = any>(
  ids: readonly string[],
  buildChunkPage: (
    chunkIds: string[],
    from: number,
    to: number,
  ) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>,
  options: FetchByIdsOptions = {},
): Promise<{ data: T[]; error: { message: string } | null }> {
  const uniqueIds = Array.from(new Set(ids.filter(Boolean)))
  if (uniqueIds.length === 0) return { data: [], error: null }

  const chunkSize = Math.max(1, options.chunkSize ?? 200)
  const concurrency = Math.max(1, options.concurrency ?? 4)
  const chunks: string[][] = []
  for (let i = 0; i < uniqueIds.length; i += chunkSize) {
    chunks.push(uniqueIds.slice(i, i + chunkSize))
  }

  const all: T[] = []
  let firstError: { message: string } | null = null

  for (let i = 0; i < chunks.length; i += concurrency) {
    const wave = chunks.slice(i, i + concurrency)
    const results = await Promise.all(
      wave.map((chunk) =>
        fetchAllRows<T>((from, to) => buildChunkPage(chunk, from, to), options),
      ),
    )
    for (const r of results) {
      if (r.error && !firstError) firstError = r.error
      if (r.data.length > 0) all.push(...r.data)
    }
  }

  return { data: all, error: firstError }
}
