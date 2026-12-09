import { describe, expect, it } from 'vitest'
import { fetchAllRows, fetchByIdsInChunks } from './fetch-all'

describe('fetchAllRows', () => {
  it('returns all rows across multiple pages past the 1000-row cap', async () => {
    const dataset = Array.from({ length: 2450 }, (_, i) => ({ id: i + 1 }))
    const calls: Array<[number, number]> = []

    const res = await fetchAllRows(async (from, to) => {
      calls.push([from, to])
      return { data: dataset.slice(from, to + 1), error: null }
    })

    expect(res.error).toBeNull()
    expect(res.data).toHaveLength(2450)
    expect(res.data[0].id).toBe(1)
    expect(res.data[2449].id).toBe(2450)
    expect(calls).toEqual([
      [0, 999],
      [1000, 1999],
      [2000, 2999],
    ])
  })

  it('stops cleanly when dataset size is an exact multiple of pageSize', async () => {
    const dataset = Array.from({ length: 2000 }, (_, i) => ({ id: i + 1 }))
    const calls: Array<[number, number]> = []

    const res = await fetchAllRows(async (from, to) => {
      calls.push([from, to])
      return { data: dataset.slice(from, to + 1), error: null }
    })

    expect(res.error).toBeNull()
    expect(res.data).toHaveLength(2000)
    expect(calls).toHaveLength(3)
  })

  it('respects maxRows safety cap', async () => {
    const res = await fetchAllRows(
      async (from, to) => ({
        data: Array.from({ length: to - from + 1 }, (_, i) => ({ id: from + i })),
        error: null,
      }),
      { pageSize: 500, maxRows: 1200 },
    )

    expect(res.error).toBeNull()
    expect(res.data).toHaveLength(1200)
  })

  it('returns partial rows and error if a page fails', async () => {
    const res = await fetchAllRows(
      async (from) => {
        if (from > 0) return { data: null, error: { message: 'boom' } }
        return { data: Array.from({ length: 10 }, (_, i) => ({ id: i })), error: null }
      },
      { pageSize: 10 },
    )

    expect(res.error).toEqual({ message: 'boom' })
    expect(res.data).toHaveLength(10)
  })
})

describe('fetchByIdsInChunks', () => {
  it('deduplicates IDs, splits into chunks, and paginates each chunk', async () => {
    const ids = ['a', 'b', 'c', 'a', 'd', 'e']
    const seenChunks: string[][] = []
    const res = await fetchByIdsInChunks(
      ids,
      async (chunk, from, to) => {
        if (from === 0) seenChunks.push(chunk)
        const rows = chunk.flatMap((id) => [
          { id: `${id}-1` },
          { id: `${id}-2` },
        ])
        return { data: rows.slice(from, to + 1), error: null }
      },
      { chunkSize: 2, pageSize: 3 },
    )

    expect(res.error).toBeNull()
    expect(seenChunks).toEqual([['a', 'b'], ['c', 'd'], ['e']])
    expect(res.data).toHaveLength(10)
  })

  it('short-circuits with empty array when no IDs are provided', async () => {
    let called = false
    const res = await fetchByIdsInChunks([], async () => {
      called = true
      return { data: [], error: null }
    })
    expect(called).toBe(false)
    expect(res).toEqual({ data: [], error: null })
  })
})
