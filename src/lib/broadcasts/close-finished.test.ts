import { describe, it, expect, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import { closeFinishedBroadcasts } from './close-finished'

type QueryResponse = { data: unknown; error: { message: string } | null }

function createMockAdmin(config: {
  open: QueryResponse
  pendingByBroadcast?: Record<string, QueryResponse>
  sentByBroadcast?: Record<string, QueryResponse>
  updateError?: { message: string } | null
}) {
  const updates: Array<{ id: string; status: string; guardStatus: string }> = []

  const admin = {
    from(table: string) {
      if (table === 'broadcasts') {
        return {
          select() {
            return {
              eq() {
                return {
                  contains() {
                    return Promise.resolve(config.open)
                  },
                }
              },
            }
          },
          update(payload: { status: string }) {
            return {
              eq(_col1: string, id: string) {
                return {
                  eq(_col2: string, guardStatus: string) {
                    updates.push({ id, status: payload.status, guardStatus })
                    return Promise.resolve({ error: config.updateError ?? null })
                  },
                }
              },
            }
          },
        }
      }

      if (table === 'broadcast_recipients') {
        return {
          select() {
            return {
              eq(_col: string, broadcastId: string) {
                return {
                  eq(_statusCol: string, _statusVal: string) {
                    return {
                      limit() {
                        return Promise.resolve(
                          config.pendingByBroadcast?.[broadcastId] ?? {
                            data: [],
                            error: null,
                          },
                        )
                      },
                    }
                  },
                  in(_statusCol: string, _statuses: string[]) {
                    return {
                      limit() {
                        return Promise.resolve(
                          config.sentByBroadcast?.[broadcastId] ?? {
                            data: [],
                            error: null,
                          },
                        )
                      },
                    }
                  },
                }
              },
            }
          },
        }
      }

      throw new Error(`Unexpected table: ${table}`)
    },
  } as unknown as SupabaseClient

  return { admin, updates }
}

describe('closeFinishedBroadcasts', () => {
  it('NEVER closes a broadcast when the pending check errors or times out', async () => {
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const { admin, updates } = createMockAdmin({
      open: { data: [{ id: 'b-1' }], error: null },
      pendingByBroadcast: {
        'b-1': { data: null, error: { message: 'canceling statement due to statement timeout' } },
      },
    })

    const res = await closeFinishedBroadcasts(admin)

    expect(res).toEqual({ closed: 0, skippedStillPending: 0, skippedOnError: 1 })
    expect(updates).toHaveLength(0)
    errSpy.mockRestore()
  })

  it('NEVER closes a broadcast when pending response data is null even without error', async () => {
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const { admin, updates } = createMockAdmin({
      open: { data: [{ id: 'b-1' }], error: null },
      pendingByBroadcast: {
        'b-1': { data: null, error: null },
      },
    })

    const res = await closeFinishedBroadcasts(admin)

    expect(res).toEqual({ closed: 0, skippedStillPending: 0, skippedOnError: 1 })
    expect(updates).toHaveLength(0)
    errSpy.mockRestore()
  })

  it('keeps broadcast open when at least one pending recipient remains', async () => {
    const { admin, updates } = createMockAdmin({
      open: { data: [{ id: 'b-1' }], error: null },
      pendingByBroadcast: {
        'b-1': { data: [{ id: 'rec-pending-1' }], error: null },
      },
    })

    const res = await closeFinishedBroadcasts(admin)

    expect(res).toEqual({ closed: 0, skippedStillPending: 1, skippedOnError: 0 })
    expect(updates).toHaveLength(0)
  })

  it('refuses to close if sent-status check fails', async () => {
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const { admin, updates } = createMockAdmin({
      open: { data: [{ id: 'b-1' }], error: null },
      pendingByBroadcast: { 'b-1': { data: [], error: null } },
      sentByBroadcast: { 'b-1': { data: null, error: { message: 'connection reset' } } },
    })

    const res = await closeFinishedBroadcasts(admin)

    expect(res).toEqual({ closed: 0, skippedStillPending: 0, skippedOnError: 1 })
    expect(updates).toHaveLength(0)
    errSpy.mockRestore()
  })

  it('marks broadcast as sent when zero pending and at least one sent', async () => {
    const { admin, updates } = createMockAdmin({
      open: { data: [{ id: 'b-1' }], error: null },
      pendingByBroadcast: { 'b-1': { data: [], error: null } },
      sentByBroadcast: { 'b-1': { data: [{ id: 'rec-sent-1' }], error: null } },
    })

    const res = await closeFinishedBroadcasts(admin)

    expect(res).toEqual({ closed: 1, skippedStillPending: 0, skippedOnError: 0 })
    expect(updates).toEqual([{ id: 'b-1', status: 'sent', guardStatus: 'sending' }])
  })

  it('marks broadcast as failed when zero pending and zero sent', async () => {
    const { admin, updates } = createMockAdmin({
      open: { data: [{ id: 'b-2' }], error: null },
      pendingByBroadcast: { 'b-2': { data: [], error: null } },
      sentByBroadcast: { 'b-2': { data: [], error: null } },
    })

    const res = await closeFinishedBroadcasts(admin)

    expect(res).toEqual({ closed: 1, skippedStillPending: 0, skippedOnError: 0 })
    expect(updates).toEqual([{ id: 'b-2', status: 'failed', guardStatus: 'sending' }])
  })
})
