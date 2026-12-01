import { NextResponse } from 'next/server'
import { requireGlobalAdmin } from '@/lib/requireGlobalAdmin'
import { supabaseAdmin } from '@/lib/supabaseAdmin'

type DeletionRequest = {
  id: string
  user_id: string | null
  subject_user_id: string | null
  tenant_id: string
  status: string
  requested_at: string
  requester_email: string | null
  transfer_to_user_id: string | null
  transfer_completed_at: string | null
  completed_at: string | null
  reviewed_at: string | null
  last_error: string | null
}

type Member = {
  tenant_id: string
  user_id: string
  user_email: string
  role: string
  active: boolean
}

function getSubjectUserId(request: DeletionRequest) {
  return request.subject_user_id ?? request.user_id
}

export async function GET(request: Request) {
  try {
    const unauthorized = await requireGlobalAdmin(request)
    if (unauthorized) return unauthorized

    const selectFields = 'id,user_id,subject_user_id,tenant_id,status,requested_at,requester_email,transfer_to_user_id,transfer_completed_at,completed_at,reviewed_at,last_error'
    const activeRequests: DeletionRequest[] = []
    let offset = 0
    const pageSize = 500

    while (true) {
      const { data, error } = await supabaseAdmin
        .from('account_deletion_requests')
        .select(selectFields)
        .in('status', ['pending', 'confirmed', 'processing'])
        .order('requested_at', { ascending: false })
        .range(offset, offset + pageSize - 1)

      if (error) return NextResponse.json({ error: error.message }, { status: 500 })
      const page = (data ?? []) as DeletionRequest[]
      activeRequests.push(...page)
      if (page.length < pageSize) break
      offset += pageSize
    }

    const { data: history, error: historyError } = await supabaseAdmin
      .from('account_deletion_requests')
      .select(selectFields)
      .in('status', ['completed', 'rejected'])
      .order('requested_at', { ascending: false })
      .limit(100)

    if (historyError) return NextResponse.json({ error: historyError.message }, { status: 500 })

    const rows = [...activeRequests, ...((history ?? []) as DeletionRequest[])]
      .sort((left, right) => new Date(right.requested_at).getTime() - new Date(left.requested_at).getTime())
    const tenantIds = Array.from(new Set(rows.flatMap((item) => [
      item.tenant_id,
      ...(item.transfer_to_user_id ? [item.transfer_to_user_id] : []),
    ])))
    let members: Member[] = []

    if (tenantIds.length > 0) {
      const { data, error } = await supabaseAdmin
        .from('tenant_members')
        .select('tenant_id,user_id,user_email,role,active')
        .in('tenant_id', tenantIds)
        .eq('active', true)

      if (error) {
        return NextResponse.json({ error: error.message }, { status: 500 })
      }
      members = (data ?? []) as Member[]
    }

    const result = rows.map((item) => {
      const subjectUserId = getSubjectUserId(item)
      const requestMembers = members.filter((member) => member.tenant_id === item.tenant_id)
      const requester = requestMembers.find((member) => member.user_id === subjectUserId)
      const isOwner = Boolean(
        item.transfer_to_user_id
        || subjectUserId === item.tenant_id
        || requester?.role === 'owner',
      )
      const transferTarget = item.transfer_to_user_id
        ? members.find((member) => member.user_id === item.transfer_to_user_id)
        : null
      const candidates = transferTarget && item.transfer_completed_at
        ? [transferTarget]
        : isOwner
          ? requestMembers.filter((member) => member.user_id !== subjectUserId && member.role !== 'owner')
          : []

      return {
        id: item.id,
        requester_user_id: subjectUserId,
        requester_email: item.requester_email ?? requester?.user_email ?? null,
        tenant_id: item.tenant_id,
        requester_role: requester?.role ?? (isOwner ? 'owner' : 'unknown'),
        status: item.status,
        requested_at: item.requested_at,
        is_owner: isOwner,
        transfer_to_user_id: item.transfer_to_user_id,
        transfer_completed_at: item.transfer_completed_at,
        completed_at: item.completed_at,
        reviewed_at: item.reviewed_at,
        last_error: item.last_error,
        transfer_candidates: candidates.map((member) => ({
          user_id: member.user_id,
          email: member.user_email,
          role: member.role,
        })),
      }
    })

    return NextResponse.json({ requests: result })
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Failed to load account deletion requests' },
      { status: 500 },
    )
  }
}

export async function POST(request: Request) {
  let requestId: string | null = null

  try {
    const unauthorized = await requireGlobalAdmin(request)
    if (unauthorized) return unauthorized

    const body = await request.json().catch(() => null) as {
      requestId?: unknown
      action?: unknown
      transferToUserId?: unknown
    } | null

    if (
      !body
      || typeof body.requestId !== 'string'
      || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(body.requestId)
      || (body.action !== 'approve' && body.action !== 'reject')
      || (body.transferToUserId !== undefined && body.transferToUserId !== null && typeof body.transferToUserId !== 'string')
    ) {
      return NextResponse.json({ error: 'Invalid account deletion action.' }, { status: 400 })
    }

    requestId = body.requestId
    const requestedTransferToUserId = typeof body.transferToUserId === 'string'
      ? body.transferToUserId
      : null

    if (
      requestedTransferToUserId
      && !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(requestedTransferToUserId)
    ) {
      return NextResponse.json({ error: 'Invalid workspace transfer target.' }, { status: 400 })
    }

    const { data: deletionRequest, error: requestError } = await supabaseAdmin
      .from('account_deletion_requests')
      .select('id,user_id,subject_user_id,tenant_id,status,requester_email,transfer_to_user_id,transfer_completed_at')
      .eq('id', requestId)
      .maybeSingle()

    if (requestError) {
      return NextResponse.json({ error: requestError.message }, { status: 500 })
    }
    if (!deletionRequest) {
      return NextResponse.json({ error: 'Account deletion request not found.' }, { status: 404 })
    }

    const row = deletionRequest as DeletionRequest
    const subjectUserId = getSubjectUserId(row)
    if (!subjectUserId) {
      return NextResponse.json({ error: 'The request does not identify an account to delete.' }, { status: 409 })
    }

    if (body.action === 'reject') {
      if (row.status !== 'pending' && row.status !== 'confirmed') {
        return NextResponse.json({ error: 'Only unprocessed requests can be rejected.' }, { status: 409 })
      }

      const { data, error } = await supabaseAdmin
        .from('account_deletion_requests')
        .update({ status: 'rejected', reviewed_at: new Date().toISOString(), last_error: null })
        .eq('id', requestId)
        .in('status', ['pending', 'confirmed'])
        .select('id')
        .maybeSingle()

      if (error) return NextResponse.json({ error: error.message }, { status: 500 })
      if (!data) return NextResponse.json({ error: 'The request changed before it could be rejected.' }, { status: 409 })

      return NextResponse.json({ success: true, status: 'rejected' })
    }

    if (!['pending', 'confirmed', 'processing'].includes(row.status)) {
      return NextResponse.json({ error: 'This deletion request is not available for processing.' }, { status: 409 })
    }

    const { data: member, error: memberError } = await supabaseAdmin
      .from('tenant_members')
      .select('tenant_id,user_id,user_email,role,active')
      .eq('tenant_id', row.tenant_id)
      .eq('user_id', subjectUserId)
      .maybeSingle()

    if (memberError) {
      return NextResponse.json({ error: memberError.message }, { status: 500 })
    }

    const storedTransferTo = row.transfer_to_user_id
    const isOwnerRequest = Boolean(
      storedTransferTo
      || subjectUserId === row.tenant_id
      || member?.role === 'owner',
    )
    const canChangeTransferTarget = row.status === 'processing' && !row.transfer_completed_at
    const transferToUserId = canChangeTransferTarget
      ? requestedTransferToUserId ?? storedTransferTo
      : storedTransferTo ?? requestedTransferToUserId

    if (
      storedTransferTo
      && requestedTransferToUserId
      && storedTransferTo !== requestedTransferToUserId
      && !canChangeTransferTarget
    ) {
      return NextResponse.json({ error: 'This request is already assigned to a different transfer target.' }, { status: 409 })
    }
    if (isOwnerRequest && !transferToUserId) {
      return NextResponse.json({ error: 'Select an active workspace member to receive ownership before deleting the owner account.' }, { status: 400 })
    }
    if (!isOwnerRequest && requestedTransferToUserId) {
      return NextResponse.json({ error: 'Workspace ownership transfer is only available for owner requests.' }, { status: 400 })
    }

    if (transferToUserId && (row.status !== 'processing' || canChangeTransferTarget)) {
      const { data: target, error: targetError } = await supabaseAdmin
        .from('tenant_members')
        .select('user_id,role,active')
        .eq('tenant_id', row.tenant_id)
        .eq('user_id', transferToUserId)
        .maybeSingle()

      if (targetError) return NextResponse.json({ error: targetError.message }, { status: 500 })
      if (!target || !target.active || target.role === 'owner' || transferToUserId === subjectUserId) {
        return NextResponse.json({ error: 'Select a different active member of this workspace.' }, { status: 400 })
      }
    }

    if (row.status === 'pending' || row.status === 'confirmed') {
      const { data: prepared, error: prepareError } = await supabaseAdmin
        .from('account_deletion_requests')
        .update({
          status: 'processing',
          user_id: null,
          subject_user_id: subjectUserId,
          requester_email: row.requester_email ?? member?.user_email ?? null,
          transfer_to_user_id: transferToUserId,
          reviewed_at: new Date().toISOString(),
          last_error: null,
        })
        .eq('id', requestId)
        .in('status', ['pending', 'confirmed'])
        .select('id')
        .maybeSingle()

      if (prepareError) return NextResponse.json({ error: prepareError.message }, { status: 500 })
      if (!prepared) return NextResponse.json({ error: 'The request changed before processing could start.' }, { status: 409 })
    } else if (canChangeTransferTarget && transferToUserId !== storedTransferTo) {
      const { data: prepared, error: prepareError } = await supabaseAdmin
        .from('account_deletion_requests')
        .update({ transfer_to_user_id: transferToUserId, reviewed_at: new Date().toISOString() })
        .eq('id', requestId)
        .eq('status', 'processing')
        .is('transfer_completed_at', null)
        .select('id')
        .maybeSingle()

      if (prepareError) return NextResponse.json({ error: prepareError.message }, { status: 500 })
      if (!prepared) return NextResponse.json({ error: 'The request changed before the transfer could be assigned.' }, { status: 409 })
    }

    if (transferToUserId) {
      const { error } = await supabaseAdmin.rpc('transfer_account_deletion_workspace', {
        p_request_id: requestId,
        p_target_user_id: transferToUserId,
      })
      if (error) throw new Error(error.message)
    }

    const { data: authUser, error: lookupError } = await supabaseAdmin.auth.admin.getUserById(subjectUserId)
    if (lookupError && lookupError.status !== 404) {
      throw new Error(`Unable to verify the account before deletion: ${lookupError.message}`)
    }
    if (authUser.user) {
      const { error: deleteError } = await supabaseAdmin.auth.admin.deleteUser(subjectUserId)
      if (deleteError) throw new Error(`Unable to delete the account: ${deleteError.message}`)
    }

    const { data: completed, error: completeError } = await supabaseAdmin
      .from('account_deletion_requests')
      .update({ status: 'completed', completed_at: new Date().toISOString(), last_error: null })
      .eq('id', requestId)
      .eq('status', 'processing')
      .select('id')
      .maybeSingle()

    if (completeError) throw new Error(`The account was deleted, but the request status could not be completed: ${completeError.message}`)
    if (!completed) throw new Error('The account was deleted, but the request status could not be completed.')

    return NextResponse.json({ success: true, status: 'completed' })
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Failed to process account deletion request'
    if (requestId) {
      const { error: updateError } = await supabaseAdmin
        .from('account_deletion_requests')
        .update({ last_error: message })
        .eq('id', requestId)
        .eq('status', 'processing')
      if (updateError) console.error('[account-deletions] Failed to record processing error:', updateError.message)
    }
    console.error('[account-deletions] Request processing failed:', error)
    return NextResponse.json({ error: message }, { status: 500 })
  }
}
