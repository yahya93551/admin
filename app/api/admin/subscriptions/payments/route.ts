import { NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/supabaseAdmin'
import { requireGlobalAdmin } from '@/lib/requireGlobalAdmin'

const PAGE_SIZE = 25

export async function GET(request: Request) {
  const unauthorized = await requireGlobalAdmin(request)
  if (unauthorized) return unauthorized

  const pageValue = new URL(request.url).searchParams.get('page') ?? '1'
  const page = Number(pageValue)
  const from = (page - 1) * PAGE_SIZE
  if (!Number.isSafeInteger(page) || page < 1 || !Number.isSafeInteger(from)) {
    return NextResponse.json({ error: 'Page must be a positive integer' }, { status: 400 })
  }

  const { data, count, error } = await supabaseAdmin
    .from('waafipay_subscription_payments')
    .select(
      'reference_id, tenant_id, amount_minor, currency, plan, duration_months, status, provider_state, provider_transaction_id, created_at, updated_at, verified_at',
      { count: 'exact' },
    )
    .order('created_at', { ascending: false })
    .range(from, from + PAGE_SIZE - 1)

  if (error) {
    console.error('Admin WaafiPay payment list could not be loaded:', error.message)
    return NextResponse.json(
      { error: 'Could not load WaafiPay payment records' },
      { status: 500, headers: { 'Cache-Control': 'no-store' } },
    )
  }

  return NextResponse.json(
    {
      payments: data ?? [],
      total: count ?? 0,
      page,
      pageSize: PAGE_SIZE,
    },
    { headers: { 'Cache-Control': 'no-store' } },
  )
}
