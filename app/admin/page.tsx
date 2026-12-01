'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import { useRouter } from 'next/navigation'
import { supabase } from '@/lib/supabase'
import { getTenantContext } from '@/lib/tenant'
import InventoryUsersManager from '@/components/InventoryUsersManager'
import SubscriptionRequestsManager from '@/components/SubscriptionRequestsManager'
import WaafiPayPaymentsManager from '@/components/WaafiPayPaymentsManager'
import AccountDeletionRequestsManager from '@/components/AccountDeletionRequestsManager'
import type { ActivityLog, TenantContext, TenantMember, UserActivitySummary } from '@/types'

interface AuthUser {
  id: string
  email: string | null
  role: string | null
  user_metadata: Record<string, unknown> | null
  created_at: string
  confirmed_at: string | null
  last_sign_in_at: string | null
}

export default function AdminDashboard() {
  const [tenant, setTenant] = useState<TenantContext | null>(null)
  const [members, setMembers] = useState<TenantMember[]>([])
  const [users, setUsers] = useState<TenantMember[]>([])
  const [authUsers, setAuthUsers] = useState<AuthUser[]>([])
  const displayedUsers = useMemo(() => (authUsers.length > 0 ? authUsers : users), [authUsers, users])
  const [logs, setLogs] = useState<ActivityLog[]>([])
  const [userLogs, setUserLogs] = useState<ActivityLog[]>([])
  const [topUsers, setTopUsers] = useState<UserActivitySummary[]>([])
  const [selectedUser, setSelectedUser] = useState<TenantMember | AuthUser | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [activeSection, setActiveSection] = useState<'overview' | 'users' | 'members' | 'logs' | 'inventory' | 'subscriptions' | 'account-deletions'>('overview')
  const [message, setMessage] = useState<string | null>(null)
  const router = useRouter()

  useEffect(() => {
    const loadContext = async () => {
      setError(null)
      try {
        setLoading(true)
        const context = await getTenantContext()
        setTenant(context)
        setActiveSection((current) =>
          !context.isGlobalAdmin
          && ['users', 'inventory', 'subscriptions', 'account-deletions'].includes(current)
            ? 'overview'
            : current
        )
      } catch (error) {
        const message = error instanceof Error ? error.message : 'Unable to authenticate'
        setError(message)
        if (message.toLowerCase().includes('authentication')) {
          router.push('/login')
        }
      } finally {
        setLoading(false)
      }
    }

    loadContext()
  }, [router])

  const fetchMembers = useCallback(async () => {
    if (!tenant) return
    let query = supabase
      .from('tenant_members')
      .select('*')
      .order('created_at', { ascending: false })
    if (!tenant.isGlobalAdmin) {
      query = query.eq('tenant_id', tenant.tenant_id)
    }
    const { data, error } = await query

    if (error) throw new Error(error.message)
    setMembers(data ?? [])
  }, [tenant])

  const fetchActivityLogs = useCallback(async () => {
    if (!tenant) return
    try {
      let query = supabase
        .from('activity_logs')
        .select('*')
        .order('created_at', { ascending: false })
        .limit(20)
      if (!tenant.isGlobalAdmin) {
        query = query.eq('tenant_id', tenant.tenant_id)
      }
      const { data, error } = await query

      if (error) throw new Error(error.message)
      setLogs(data ?? [])
    } catch (error) {
      if (error instanceof Error && error.message.includes('schema cache')) {
        setLogs([])
        return
      }
      throw error
    }
  }, [tenant])

  const fetchActivitySummary = useCallback(async () => {
    const response = await fetch('/api/admin/activity-summary')
    if (!response.ok) {
      const json = await response.json()
      throw new Error(json.error || 'Failed to load activity summary')
    }
    const json = await response.json()
    setTopUsers(json.users ?? [])
  }, [])

  const fetchAllUsers = useCallback(async () => {
    if (!tenant) return
    const { data, error } = await supabase
      .from('tenant_members')
      .select('*')
      .order('created_at', { ascending: false })

    if (error) throw new Error(error.message)
    setUsers(data ?? [])
  }, [tenant])

  const fetchAuthUsers = useCallback(async () => {
    if (!tenant) return
    const response = await fetch('/api/admin/users')
    if (!response.ok) {
      const json = await response.json()
      throw new Error(json.error || 'Failed to fetch auth users')
    }
    const json = await response.json()
    setAuthUsers(json.users ?? [])
  }, [tenant])

  const fetchUserLogs = useCallback(async (userId: string) => {
    if (!tenant) return
    try {
      let query = supabase
        .from('activity_logs')
        .select('*')
        .eq('performed_by', userId)
        .order('created_at', { ascending: false })
        .limit(10)
      if (!tenant.isGlobalAdmin) {
        query = query.eq('tenant_id', tenant.tenant_id)
      }
      const { data, error } = await query

      if (error) throw new Error(error.message)
      setUserLogs(data ?? [])
    } catch (error) {
      if (error instanceof Error && error.message.includes('schema cache')) {
        setUserLogs([])
        return
      }
      throw error
    }
  }, [tenant])

  useEffect(() => {
    if (!tenant) return

    const loadData = async () => {
      setLoading(true)
      setError(null)
      try {
        if (tenant.isGlobalAdmin) {
          await Promise.all([fetchAllUsers(), fetchAuthUsers(), fetchMembers()])
          await fetchActivitySummary().catch((error) => {
            if (error instanceof Error && error.message.includes('schema cache')) {
              setTopUsers([])
              return
            }
            throw error
          })
          await fetchActivityLogs().catch((error) => {
            if (error instanceof Error && error.message.includes('schema cache')) {
              setMessage('Activity logs are unavailable because the activity_logs table does not exist.')
              setLogs([])
              return
            }
            throw error
          })
        } else {
          await Promise.all([fetchMembers(), fetchActivityLogs()])
        }
      } catch (error) {
        setError(error instanceof Error ? error.message : 'Failed to load admin data')
      } finally {
        setLoading(false)
      }
    }

    void loadData()
  }, [
    tenant,
    fetchActivityLogs,
    fetchActivitySummary,
    fetchAllUsers,
    fetchAuthUsers,
    fetchMembers,
  ])

  const toggleMemberActive = async (member: TenantMember) => {
    if (!tenant) return
    setLoading(true)
    setError(null)
    try {
      const query = supabase.from('tenant_members').update({ active: !member.active }).eq('id', member.id)
      const { error } = tenant.isGlobalAdmin ? await query : await query.eq('tenant_id', tenant.tenant_id)
      if (error) throw new Error(error.message)
      setMessage('Member status updated.')
      if (tenant.isGlobalAdmin) {
        await fetchAllUsers()
      } else {
        await fetchMembers()
      }
    } catch (error) {
      setError(error instanceof Error ? error.message : 'Failed to update member')
    } finally {
      setLoading(false)
    }
  }

  const handleLogout = async () => {
    await supabase.auth.signOut()
    router.push('/login')
  }

  const selectedUserEmail = selectedUser
    ? 'user_email' in selectedUser
      ? selectedUser.user_email
      : selectedUser.email ?? ''
    : ''

  if (!tenant) {
    if (error) {
      return (
        <div className="min-h-screen flex items-center justify-center bg-gray-50 px-4">
          <div className="max-w-lg rounded-3xl border border-slate-200 bg-white p-10 text-center shadow-sm">
            <p className="text-lg font-semibold text-slate-900">Unable to load admin dashboard</p>
            <p className="mt-3 text-sm text-slate-600">{error}</p>
            <button
              onClick={() => router.push('/login')}
              className="mt-6 rounded-2xl bg-slate-900 px-5 py-3 text-sm font-semibold text-white hover:bg-slate-800"
            >
              Go back to login
            </button>
          </div>
        </div>
      )
    }

    return (
      <div className="min-h-screen flex items-center justify-center bg-gray-50">
        <div className="text-gray-700">Loading admin dashboard...</div>
      </div>
    )
  }

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      <div className="border-b border-slate-200 bg-white/95 shadow-sm sticky top-0 z-20">
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-4 px-4 py-4 sm:px-6 lg:px-8">
          <div>
            <h1 className="text-xl font-semibold">Inventory Admin</h1>
            <p className="text-sm text-slate-600">
              Tenant: {tenant.isGlobalAdmin ? 'All tenants' : tenant.tenant_id} • Role: {tenant.role}
            </p>
          </div>
          <div className="flex items-center gap-3">
            <span className="text-sm text-slate-700">{tenant.user_email}</span>
            <button
              onClick={handleLogout}
              className="rounded bg-rose-600 px-4 py-2 text-sm font-medium text-white shadow-sm transition hover:bg-rose-500"
            >
              Logout
            </button>
          </div>
        </div>
      </div>

      <main className="mx-auto max-w-7xl space-y-6 px-4 py-6 sm:px-6 lg:px-8">
        <nav className="rounded-3xl border border-slate-200 bg-white p-4 shadow-sm">
          <div className="text-sm font-semibold uppercase tracking-[0.15em] text-slate-500 mb-3">Navigation</div>
          <div className="flex gap-3 overflow-x-auto pb-1">
            {(tenant.isGlobalAdmin
              ? (['users', 'overview', 'inventory', 'subscriptions', 'account-deletions', 'logs'] as const)
              : (['overview', 'members', 'logs'] as const)
            ).map((section) => (
              <button
                key={section}
                onClick={() => setActiveSection(section)}
                className={`shrink-0 rounded-2xl px-4 py-3 text-sm font-medium transition ${
                  activeSection === section
                    ? 'bg-slate-900 text-white'
                    : 'text-slate-700 hover:bg-slate-100'
                }`}
              >
                {section === 'inventory'
                  ? 'Inventory Users'
                  : section === 'subscriptions'
                  ? 'Subscription Requests'
                  : section === 'account-deletions'
                  ? 'Account Deletions'
                  : section.charAt(0).toUpperCase() + section.slice(1)}
              </button>
            ))}
          </div>
        </nav>

        <section className="space-y-6">
          {(error || message || loading) && (
            <div className="space-y-2">
              {error && <div className="rounded-2xl bg-rose-50 p-4 text-sm text-rose-700">{error}</div>}
              {message && <div className="rounded-2xl bg-emerald-50 p-4 text-sm text-emerald-700">{message}</div>}
              {loading && <div className="rounded-2xl bg-slate-100 p-4 text-sm text-slate-700">Working…</div>}
            </div>
          )}

          {activeSection === 'overview' && (
            <div className="space-y-6">
              {tenant.isGlobalAdmin && <SubscriptionRequestsManager />}

              {tenant.isGlobalAdmin && topUsers.length > 0 && (
                <div className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm">
                  <div className="flex items-center justify-between gap-4">
                    <div>
                      <p className="text-sm font-semibold text-slate-900">Most active users</p>
                      <p className="text-sm text-slate-500">Ranked by recorded activity across the system.</p>
                    </div>
                    <span className="text-xs text-slate-500">Top {topUsers.length}</span>
                  </div>
                  <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
                    {topUsers.map((user, index) => (
                      <div key={user.user_id} className="rounded-2xl bg-slate-50 p-4">
                        <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">#{index + 1}</p>
                        <p className="mt-2 truncate text-sm font-semibold text-slate-900" title={user.user_email ?? user.user_id}>
                          {user.user_email || user.user_id}
                        </p>
                        <p className="mt-1 text-xs text-slate-500">{user.activity_count} recorded actions</p>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                <div className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm">
                  <p className="text-sm text-slate-500">{tenant.isGlobalAdmin ? 'All users' : 'Team members'}</p>
                  <p className="mt-2 text-3xl font-semibold text-slate-900">{tenant.isGlobalAdmin ? displayedUsers.length : members.length}</p>
                </div>
                <div className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm">
                  <p className="text-sm text-slate-500">Recent activity</p>
                  <p className="mt-2 text-3xl font-semibold text-slate-900">{logs.length}</p>
                </div>
                <div className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm">
                  <p className="text-sm text-slate-500">Active users</p>
                  <p className="mt-2 text-3xl font-semibold text-slate-900">{(tenant.isGlobalAdmin ? users : members).filter((u) => u.active).length}</p>
                </div>
              </div>

              <div className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm">
                <div className="mb-4">
                  <p className="text-sm font-semibold text-slate-900">Quick notes</p>
                  <p className="text-sm text-slate-500">
                    {tenant.isGlobalAdmin
                      ? `Viewing ${users.length} users across all tenants.`
                      : `Viewing ${members.length} tenant members.`}
                  </p>
                </div>

                <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                  <div className="rounded-3xl bg-slate-50 p-4">
                    <p className="text-sm text-slate-500">Users loaded</p>
                    <p className="mt-2 text-2xl font-semibold text-slate-900">{displayedUsers.length}</p>
                  </div>
                  <div className="rounded-3xl bg-slate-50 p-4">
                    <p className="text-sm text-slate-500">Logs loaded</p>
                    <p className="mt-2 text-2xl font-semibold text-slate-900">{logs.length}</p>
                  </div>
                  <div className="rounded-3xl bg-slate-50 p-4">
                    <p className="text-sm text-slate-500">Selected section</p>
                    <p className="mt-2 text-2xl font-semibold text-slate-900">{activeSection.charAt(0).toUpperCase() + activeSection.slice(1)}</p>
                  </div>
                </div>
              </div>
            </div>
          )}

          {activeSection === 'account-deletions' && tenant.isGlobalAdmin && (
            <AccountDeletionRequestsManager />
          )}

          {activeSection === 'users' && tenant.isGlobalAdmin && (
            <div className="space-y-6 rounded-3xl border border-slate-200 bg-white p-6 shadow-sm">
              <div>
                <h2 className="text-lg font-semibold text-slate-900">All Users</h2>
                <p className="text-sm text-slate-500">Manage users across all tenants.</p>
              </div>

              <div className="overflow-hidden rounded-3xl border border-slate-200">
                <table className="min-w-full divide-y divide-slate-200 text-sm">
                  <thead className="bg-slate-50">
                    <tr>
                      <th className="px-4 py-3 text-left font-semibold text-slate-700">Email</th>
                      <th className="px-4 py-3 text-left font-semibold text-slate-700">Tenant</th>
                      <th className="px-4 py-3 text-left font-semibold text-slate-700">Role</th>
                      <th className="px-4 py-3 text-left font-semibold text-slate-700">Status</th>
                      <th className="px-4 py-3 text-left font-semibold text-slate-700">Created</th>
                      <th className="px-4 py-3 text-right font-semibold text-slate-700">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 bg-white">
                    {displayedUsers.map((user) => {
                      const email = 'user_email' in user ? user.user_email : user.email ?? ''
                      const tenantId = 'tenant_id' in user ? user.tenant_id : 'N/A'
                      const role = user.role ?? 'authenticated'
                      const status = 'active' in user ? (user.active ? 'Active' : 'Inactive') : user.confirmed_at ? 'Active' : 'Pending'
                      const createdAt = new Date(user.created_at).toLocaleDateString()
                      const userId = 'user_id' in user ? user.user_id : user.id

                      return (
                        <tr key={user.id}>
                          <td className="px-4 py-3 text-slate-900">{email}</td>
                          <td className="px-4 py-3 text-slate-600 text-xs font-mono">
                            {tenantId === 'N/A' ? 'N/A' : `${tenantId.substring(0, 8)}...`}
                          </td>
                          <td className="px-4 py-3 text-slate-700">{role}</td>
                          <td className="px-4 py-3 text-slate-700">{status}</td>
                          <td className="px-4 py-3 text-slate-700 text-xs">{createdAt}</td>
                          <td className="px-4 py-3 text-right space-x-2">
                            <button
                              onClick={() => {
                                setSelectedUser(user)
                                fetchUserLogs(userId)
                                setActiveSection('logs')
                              }}
                              className="rounded-2xl bg-blue-600 px-3 py-1 text-xs font-semibold text-white hover:bg-blue-500"
                            >
                              View Logs
                            </button>
                          </td>
                        </tr>
                      )
                    })}
                    {users.length === 0 && (
                      <tr>
                        <td colSpan={6} className="px-4 py-10 text-center text-sm text-slate-500">
                          No users found.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>

              <div className="rounded-3xl bg-blue-50 p-4">
                <p className="text-sm text-blue-900">
                  <strong>Global Admin Mode:</strong> You are viewing all users across all tenants. Use the actions above to manage user access.
                </p>
              </div>
            </div>
          )}

          {activeSection === 'members' && !tenant.isGlobalAdmin && (
            <div className="space-y-6 rounded-3xl border border-slate-200 bg-white p-6 shadow-sm">
              <div>
                <h2 className="text-lg font-semibold text-slate-900">Tenant Members</h2>
                <p className="text-sm text-slate-500">Review who has access and update member status.</p>
              </div>

              <div className="overflow-hidden rounded-3xl border border-slate-200">
                <table className="min-w-full divide-y divide-slate-200 text-sm">
                  <thead className="bg-slate-50">
                    <tr>
                      <th className="px-4 py-3 text-left font-semibold text-slate-700">Email</th>
                      <th className="px-4 py-3 text-left font-semibold text-slate-700">Role</th>
                      <th className="px-4 py-3 text-left font-semibold text-slate-700">Status</th>
                      <th className="px-4 py-3 text-right font-semibold text-slate-700">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 bg-white">
                    {members.map((member) => (
                      <tr key={member.id}>
                        <td className="px-4 py-3 text-slate-900">{member.user_email}</td>
                        <td className="px-4 py-3 text-slate-700">{member.role}</td>
                        <td className="px-4 py-3 text-slate-700">{member.active ? 'Active' : 'Inactive'}</td>
                        <td className="px-4 py-3 text-right">
                          <button
                            onClick={() => toggleMemberActive(member)}
                            className="rounded-2xl bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800"
                          >
                            {member.active ? 'Disable' : 'Enable'}
                          </button>
                        </td>
                      </tr>
                    ))}
                    {members.length === 0 && (
                      <tr>
                        <td colSpan={4} className="px-4 py-10 text-center text-sm text-slate-500">
                          No tenant members found.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {activeSection === 'inventory' && tenant.isGlobalAdmin && (
            <div className="space-y-6 rounded-3xl border border-slate-200 bg-white p-6 shadow-sm">
              <InventoryUsersManager />
            </div>
          )}

          {activeSection === 'subscriptions' && tenant.isGlobalAdmin && (
            <div className="space-y-6">
              <WaafiPayPaymentsManager />
              <div className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm">
                <SubscriptionRequestsManager />
              </div>
            </div>
          )}

          {activeSection === 'logs' && (
            <div className="space-y-6 rounded-3xl border border-slate-200 bg-white p-6 shadow-sm">
              <div className="flex items-center justify-between">
                <div>
                  <h2 className="text-lg font-semibold text-slate-900">
                    {selectedUser ? `Logs for ${selectedUserEmail}` : 'Activity Logs'}
                  </h2>
                  <p className="text-sm text-slate-500">
                    {selectedUser ? 'Recent actions by this user.' : 'Recent actions on your tenant.'}
                  </p>
                </div>
                {selectedUser && (
                  <button
                    onClick={() => {
                      setSelectedUser(null)
                      fetchActivityLogs()
                    }}
                    className="rounded-2xl bg-slate-100 px-4 py-2 text-sm text-slate-700 hover:bg-slate-200"
                  >
                    View All Logs
                  </button>
                )}
              </div>

              <div className="space-y-4">
                {(selectedUser ? userLogs : logs).map((log) => (
                  <div key={log.id} className="rounded-3xl border border-slate-200 bg-slate-50 p-4">
                    <div className="flex items-center justify-between gap-4">
                      <div>
                        <p className="text-sm font-semibold text-slate-900">{log.action}</p>
                        <p className="text-xs text-slate-500">Entity: {log.entity}</p>
                        <p className="text-xs text-slate-500">
                          Performed by: {log.performed_by_email || log.performed_by}
                        </p>
                      </div>
                      <span className="text-xs text-slate-500">{new Date(log.created_at).toLocaleString()}</span>
                    </div>
                    {(log.entity_id || log.endpoint || log.http_method || log.status_code) && (
                      <div className="mt-3 grid gap-1 text-xs text-slate-500 sm:grid-cols-2">
                        {log.entity_id && <span>Entity ID: {log.entity_id}</span>}
                        {log.http_method && <span>Method: {log.http_method}</span>}
                        {log.endpoint && <span>Endpoint: {log.endpoint}</span>}
                        {typeof log.status_code === 'number' && <span>Status: {log.status_code}</span>}
                      </div>
                    )}
                    {log.details && (
                      <pre className="mt-3 overflow-x-auto whitespace-pre-wrap rounded-2xl bg-white p-3 text-xs text-slate-600">
                        {JSON.stringify(log.details, null, 2)}
                      </pre>
                    )}
                  </div>
                ))}
                {(selectedUser ? userLogs : logs).length === 0 && (
                  <div className="rounded-3xl border border-slate-200 bg-slate-50 p-6 text-slate-500">
                    {selectedUser ? 'No logs found for this user.' : 'No activity logs available.'}
                  </div>
                )}
              </div>
            </div>
          )}
        </section>
      </main>
    </div>
  )
}
