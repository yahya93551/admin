'use client'

import { useCallback, useEffect, useState } from 'react'

interface TransferCandidate {
  user_id: string
  email: string
  role: string
}

interface DeletionRequest {
  id: string
  requester_user_id: string | null
  requester_email: string | null
  tenant_id: string
  requester_role: string
  status: string
  requested_at: string
  is_owner: boolean
  transfer_to_user_id: string | null
  transfer_completed_at: string | null
  completed_at: string | null
  reviewed_at: string | null
  last_error: string | null
  transfer_candidates: TransferCandidate[]
}

function formatTimestamp(value: string | null | undefined) {
  return value ? new Date(value).toLocaleString() : '—'
}

function shortId(value: string | null | undefined) {
  return value ? `${value.slice(0, 8)}…${value.slice(-4)}` : 'Unavailable'
}

async function fetchRequests(): Promise<DeletionRequest[]> {
  const response = await fetch('/api/admin/account-deletions', { cache: 'no-store' })
  const json = await response.json()
  if (!response.ok) throw new Error(json.error || 'Failed to load deletion requests')
  if (!Array.isArray(json.requests)) throw new Error('Deletion request response was invalid')
  return json.requests as DeletionRequest[]
}

export default function AccountDeletionRequestsManager() {
  const [requests, setRequests] = useState<DeletionRequest[]>([])
  const [selectedTargets, setSelectedTargets] = useState<Record<string, string>>({})
  const [loading, setLoading] = useState(true)
  const [processingId, setProcessingId] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [message, setMessage] = useState<string | null>(null)
  const [lastUpdated, setLastUpdated] = useState<string | null>(null)

  const loadRequests = useCallback(async () => {
    try {
      const nextRequests = await fetchRequests()
      setRequests(nextRequests)
      setError(null)
      setSelectedTargets((current) => {
        const next = { ...current }
        for (const item of nextRequests) {
          if (item.transfer_to_user_id) next[item.id] = item.transfer_to_user_id
        }
        return next
      })
      setLastUpdated(new Date().toISOString())
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : 'Failed to load deletion requests')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    const initialLoad = window.setTimeout(() => void loadRequests(), 0)
    const interval = window.setInterval(() => void loadRequests(), 30000)
    return () => {
      window.clearTimeout(initialLoad)
      window.clearInterval(interval)
    }
  }, [loadRequests])

  const handleAction = async (item: DeletionRequest, action: 'approve' | 'reject') => {
    const transferToUserId = selectedTargets[item.id] ?? item.transfer_to_user_id
    if (action === 'approve' && item.is_owner && !transferToUserId) {
      setError('Select an active workspace member to receive ownership first.')
      return
    }

    const target = item.transfer_candidates.find((candidate) => candidate.user_id === transferToUserId)
    const description = action === 'reject'
      ? `Reject the deletion request for ${item.requester_email || shortId(item.requester_user_id)}? The account and workspace will remain unchanged.`
      : item.is_owner
        ? `Delete ${item.requester_email || shortId(item.requester_user_id)} and transfer the workspace to ${target?.email || shortId(transferToUserId)}? Shared workspace data will be preserved.`
        : `Permanently delete ${item.requester_email || shortId(item.requester_user_id)}? Shared workspace data will be preserved.`

    if (!window.confirm(description)) return
    if (action === 'approve' && window.prompt('Type DELETE to permanently delete this account.') !== 'DELETE') return

    setProcessingId(item.id)
    setError(null)
    setMessage(null)
    try {
      const response = await fetch('/api/admin/account-deletions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          requestId: item.id,
          action,
          ...(action === 'approve' && transferToUserId ? { transferToUserId } : {}),
        }),
      })
      const json = await response.json()
      if (!response.ok) throw new Error(json.error || 'Account deletion action failed')

      setMessage(action === 'approve'
        ? 'Account deletion completed. Shared workspace data was preserved.'
        : 'Account deletion request rejected.')
      await loadRequests()
    } catch (actionError) {
      const errorMessage = actionError instanceof Error ? actionError.message : 'Account deletion action failed'
      await loadRequests()
      setError(errorMessage)
    } finally {
      setProcessingId(null)
    }
  }

  const activeRequests = requests.filter((item) => (
    item.status === 'pending' || item.status === 'confirmed' || item.status === 'processing'
  ))
  const history = requests.filter((item) => (
    item.status !== 'pending' && item.status !== 'confirmed' && item.status !== 'processing'
  ))

  return (
    <div className="space-y-5 rounded-3xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <h2 className="text-lg font-semibold text-slate-900">Account deletion requests</h2>
          <p className="mt-1 max-w-3xl text-sm text-slate-600">
            Approval permanently deletes the requesting account. Shared workspace data is retained.
            Owner requests require transferring the workspace to an active member first. User-linked
            sessions, security/export requests, and stock allocations may be removed by database cascades.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void loadRequests()}
          disabled={loading}
          className="shrink-0 rounded-xl border border-slate-300 px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
        >
          Refresh
        </button>
      </div>

      {lastUpdated && <p className="text-xs text-slate-500">Updated {formatTimestamp(lastUpdated)}</p>}
      {error && <div role="alert" className="rounded-2xl bg-rose-50 p-3 text-sm text-rose-700">{error}</div>}
      {message && <div role="status" className="rounded-2xl bg-emerald-50 p-3 text-sm text-emerald-700">{message}</div>}

      {loading ? (
        <div className="rounded-2xl bg-slate-50 p-5 text-sm text-slate-600">Loading deletion requests…</div>
      ) : activeRequests.length === 0 ? (
        <div className="rounded-2xl bg-slate-50 p-5 text-sm text-slate-600">No deletion requests need review.</div>
      ) : (
        <div className="space-y-4">
          {activeRequests.map((item) => {
            const busy = processingId === item.id
            const candidates = item.transfer_candidates
            const selectedTarget = selectedTargets[item.id] ?? item.transfer_to_user_id ?? ''

            return (
              <article key={item.id} className="rounded-2xl border border-amber-200 bg-amber-50/50 p-4">
                <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
                  <div className="min-w-0 space-y-1">
                    <p className="break-all font-semibold text-slate-900">{item.requester_email || 'Email unavailable'}</p>
                    <p className="text-xs text-slate-600">Requested {formatTimestamp(item.requested_at)} · Status: {item.status}</p>
                    <p className="break-all font-mono text-xs text-slate-500">User: {item.requester_user_id || 'Unavailable'}</p>
                    <p className="break-all font-mono text-xs text-slate-500">Workspace: {item.tenant_id}</p>
                    {item.last_error && (
                      <p className="mt-2 text-sm text-rose-700">Last processing error: {item.last_error}</p>
                    )}
                  </div>
                  <div className="flex shrink-0 flex-wrap gap-2">
                    <button
                      type="button"
                      disabled={busy || (item.is_owner && (!candidates.length || !selectedTarget))}
                      onClick={() => void handleAction(item, 'approve')}
                      className="rounded-xl bg-rose-600 px-4 py-2 text-sm font-semibold text-white hover:bg-rose-500 disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      {busy ? 'Processing…' : item.status === 'processing' ? 'Resume deletion' : 'Approve & delete'}
                    </button>
                    {(item.status === 'pending' || item.status === 'confirmed') && (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleAction(item, 'reject')}
                        className="rounded-xl border border-slate-300 px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-white disabled:opacity-50"
                      >
                        Reject
                      </button>
                    )}
                  </div>
                </div>

                {item.is_owner ? (
                  <div className="mt-4 max-w-xl">
                    {item.transfer_to_user_id && item.transfer_completed_at ? (
                      <p className="text-sm text-slate-700">
                        Workspace transfer assigned to {candidates[0]?.email || shortId(item.transfer_to_user_id)}.
                        {' '}Ownership transfer is complete.
                      </p>
                    ) : candidates.length > 0 ? (
                      <>
                        <label htmlFor={`transfer-${item.id}`} className="mb-1 block text-sm font-medium text-slate-800">
                          Transfer workspace ownership to
                        </label>
                        <select
                          id={`transfer-${item.id}`}
                          value={selectedTarget}
                          onChange={(event) => setSelectedTargets((current) => ({ ...current, [item.id]: event.target.value }))}
                          disabled={busy}
                          className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-800"
                        >
                          <option value="">Select an active member</option>
                          {candidates.map((candidate) => (
                            <option key={candidate.user_id} value={candidate.user_id}>
                              {candidate.email} · {candidate.role}
                            </option>
                          ))}
                        </select>
                        <p className="mt-2 text-xs text-slate-600">
                          The selected member must not already own another workspace. The backend checks this again before transferring records.
                        </p>
                      </>
                    ) : (
                      <p className="text-sm text-amber-800">
                        No eligible active member can receive ownership. Add or activate a workspace member before approving this request.
                      </p>
                    )}
                  </div>
                ) : (
                  <p className="mt-3 text-sm text-slate-700">
                    Only this account will be deleted. Shared product, customer, sales, debt, and subscription records remain; user-linked stock allocations may be removed.
                  </p>
                )}
              </article>
            )
          })}
        </div>
      )}

      {history.length > 0 && (
        <details className="rounded-2xl border border-slate-200 p-4">
          <summary className="cursor-pointer text-sm font-semibold text-slate-800">Request history ({history.length})</summary>
          <div className="mt-3 divide-y divide-slate-100">
            {history.map((item) => (
              <div key={item.id} className="flex flex-col gap-1 py-3 text-sm sm:flex-row sm:items-center sm:justify-between">
                <span className="break-all text-slate-700">{item.requester_email || shortId(item.requester_user_id)}</span>
                <span className="text-slate-500">{item.status} · {formatTimestamp(item.completed_at || item.reviewed_at)}</span>
              </div>
            ))}
          </div>
        </details>
      )}
    </div>
  )
}
