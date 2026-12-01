'use client'

import { useCallback, useEffect, useState } from 'react'

interface WaafiPayPayment {
  reference_id: string
  tenant_id: string
  amount_minor: number
  currency: string
  plan: string
  duration_months: number
  status: 'pending' | 'succeeded' | 'failed'
  provider_state: string | null
  provider_transaction_id: string | null
  created_at: string
  updated_at: string
  verified_at: string | null
}

interface PaymentPage {
  payments: WaafiPayPayment[]
  total: number
  page: number
  pageSize: number
}

function formatTimestamp(value: string | null | undefined) {
  if (!value) return '—'
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? '—' : date.toLocaleString()
}

function formatAmount(amountMinor: number, currency: string) {
  if (!Number.isSafeInteger(amountMinor)) return '—'
  return `${currency} ${(amountMinor / 100).toFixed(2)}`
}

function statusStyle(status: WaafiPayPayment['status']) {
  if (status === 'succeeded') return 'bg-emerald-100 text-emerald-800'
  if (status === 'failed') return 'bg-rose-100 text-rose-800'
  return 'bg-amber-100 text-amber-800'
}

export default function WaafiPayPaymentsManager() {
  const [result, setResult] = useState<PaymentPage>({
    payments: [],
    total: 0,
    page: 1,
    pageSize: 25,
  })
  const [page, setPage] = useState(1)
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [lastUpdated, setLastUpdated] = useState<string | null>(null)

  const fetchPayments = useCallback(async (signal?: AbortSignal): Promise<PaymentPage> => {
    const response = await fetch(`/api/admin/subscriptions/payments?page=${page}`, {
      cache: 'no-store',
      signal,
    })
    const data = await response.json()
    if (!response.ok) {
      throw new Error(data.error || 'Could not load WaafiPay payment records')
    }
    return data as PaymentPage
  }, [page])

  useEffect(() => {
    let active = true
    const refreshPayments = async () => {
      try {
        const data = await fetchPayments()
        if (!active) return
        setResult(data)
        setLastUpdated(new Date().toISOString())
        setError(null)
      } catch (loadError) {
        if (active) {
          setError(loadError instanceof Error
            ? loadError.message
            : 'Could not load WaafiPay payment records')
        }
      } finally {
        if (active) setLoading(false)
      }
    }

    void refreshPayments()
    const interval = window.setInterval(() => {
      void refreshPayments()
    }, 15000)

    return () => {
      active = false
      window.clearInterval(interval)
    }
  }, [fetchPayments])

  const refresh = async () => {
    setRefreshing(true)
    try {
      setResult(await fetchPayments())
      setLastUpdated(new Date().toISOString())
      setError(null)
    } catch (loadError) {
      setError(loadError instanceof Error
        ? loadError.message
        : 'Could not load WaafiPay payment records')
    } finally {
      setRefreshing(false)
    }
  }

  const pageCount = Math.max(1, Math.ceil(result.total / result.pageSize))

  return (
    <section className="space-y-4 rounded-3xl border border-slate-200 bg-white p-5 shadow-sm">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="text-lg font-semibold text-slate-900">WaafiPay payment activity</h2>
          <p className="text-sm text-slate-500">
            Read-only provider payment statuses. Pending records remain visible until confirmed.
          </p>
          <p className="mt-1 text-xs text-slate-500" aria-live="polite">
            {lastUpdated
              ? `Last refreshed ${formatTimestamp(lastUpdated)} · refreshes every 15 seconds`
              : 'Payment statuses refresh every 15 seconds'}
          </p>
        </div>
        <button
          type="button"
          onClick={() => void refresh()}
          disabled={loading || refreshing}
          className="rounded-xl border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50"
        >
          {refreshing ? 'Refreshing…' : 'Refresh'}
        </button>
      </div>

      {error && (
        <div role="alert" className="rounded-2xl bg-rose-50 p-3 text-sm text-rose-700">
          {error}
        </div>
      )}

      {loading ? (
        <div className="rounded-2xl bg-slate-50 p-5 text-sm text-slate-600">Loading payment activity…</div>
      ) : result.payments.length === 0 ? (
        <div className="rounded-2xl bg-slate-50 p-5 text-sm text-slate-600">No WaafiPay payment records found.</div>
      ) : (
        <>
          <div className="overflow-x-auto rounded-2xl border border-slate-200">
            <table className="w-full text-left text-sm">
              <thead className="bg-slate-50 text-slate-700">
                <tr>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3">Reference</th>
                  <th className="px-4 py-3">Tenant</th>
                  <th className="px-4 py-3">Plan</th>
                  <th className="px-4 py-3">Amount</th>
                  <th className="px-4 py-3">Provider state</th>
                  <th className="px-4 py-3">Submitted</th>
                  <th className="px-4 py-3">Confirmed</th>
                </tr>
              </thead>
              <tbody>
                {result.payments.map((payment) => (
                  <tr key={payment.reference_id} className="border-t border-slate-200">
                    <td className="px-4 py-3">
                      <span className={`rounded-full px-2.5 py-1 text-xs font-semibold capitalize ${statusStyle(payment.status)}`}>
                        {payment.status}
                      </span>
                    </td>
                    <td className="px-4 py-3 font-mono text-xs text-slate-800">{payment.reference_id}</td>
                    <td className="px-4 py-3 font-mono text-xs text-slate-700">{payment.tenant_id}</td>
                    <td className="px-4 py-3 capitalize text-slate-700">
                      {payment.plan} · {payment.duration_months} mo
                    </td>
                    <td className="px-4 py-3 text-slate-800">{formatAmount(payment.amount_minor, payment.currency)}</td>
                    <td className="px-4 py-3 text-slate-700">{payment.provider_state || '—'}</td>
                    <td className="px-4 py-3 text-xs text-slate-600">{formatTimestamp(payment.created_at)}</td>
                    <td className="px-4 py-3 text-xs text-slate-600">{formatTimestamp(payment.verified_at)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="flex items-center justify-between gap-3 text-sm text-slate-600">
            <span>
              {result.total === 0
                ? 'No records'
                : `${(page - 1) * result.pageSize + 1}–${Math.min(page * result.pageSize, result.total)} of ${result.total}`}
            </span>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setPage((current) => Math.max(1, current - 1))}
                disabled={page <= 1 || loading}
                className="rounded-lg border border-slate-300 px-3 py-1.5 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50"
              >
                Previous
              </button>
              <span className="px-2 py-1.5">Page {page} of {pageCount}</span>
              <button
                type="button"
                onClick={() => setPage((current) => Math.min(pageCount, current + 1))}
                disabled={page >= pageCount || loading}
                className="rounded-lg border border-slate-300 px-3 py-1.5 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50"
              >
                Next
              </button>
            </div>
          </div>
        </>
      )}
    </section>
  )
}
