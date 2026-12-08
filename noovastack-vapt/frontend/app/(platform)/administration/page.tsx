'use client';

import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, Bot, CheckCircle, Database, FileText, Lock, Plus, RefreshCw, Settings, ShieldCheck, SlidersHorizontal, Users, X, XCircle } from 'lucide-react';
import { toast } from 'sonner';
import { PageHeader } from '@/components/layout/page-header';
import { Card, CardContent, CardHeader } from '@/components/ui/card';
import { DataTable } from '@/components/tables/data-table';
import { StatusBadge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Field, Input, Select } from '@/components/ui/input';
import { useAuth } from '@/hooks/use-auth';
import { api, type AdminSettings, type TelegramIntegration } from '@/lib/api-client';
import { canAccess } from '@/lib/permissions';
import type { Approval, Asset, ScanProfile, User } from '@/types';

const ADMIN_ONLY = ['admin'] as const;
const APPROVERS = ['admin', 'manager', 'security_team'] as const;

const roles = ['admin', 'manager', 'security_team', 'analyst', 'viewer'];
const roleLabels: Record<string, string> = {
  admin:         'System Administrator',
  manager:       'Manager',
  security_team: 'Security Team',
  analyst:       'Analyst (Normal User)',
  viewer:        'Viewer (Read-only)',
};
const roleDescriptions: Record<string, string> = {
  admin:         'Full platform access — manage users, approve scans, configure settings.',
  manager:       'Manage projects and engagements, approve and launch scans.',
  security_team: 'Same level as Manager — run scans, validate findings, generate reports.',
  analyst:       'Submit scan requests and tickets; admins review and run them.',
  viewer:        'Read-only access — can view findings and reports, nothing more.',
};
const adminSections = ['Tool Policies', 'Safety Policies', 'Report Templates', 'Platform Settings', 'Telegram Notifications'];
const telegramCategories = [
  ['projects', 'Projects'],
  ['scans', 'Scans & schedules'],
  ['findings', 'Findings & retests'],
  ['patches', 'Patch management'],
  ['mitigations', 'Mitigation management'],
  ['approvals', 'Approval decisions'],
  ['reports', 'Report activity'],
  ['assets', 'Assets & discovery'],
  ['system', 'Administration & system'],
] as const;
const telegramFindingSeverities = [
  ['critical', 'Critical'],
  ['high', 'High'],
  ['medium', 'Medium'],
  ['low', 'Low'],
  ['informational', 'Informational'],
] as const;

type UserProfileDraft = Pick<User, 'email' | 'username' | 'full_name' | 'role'> & { is_active: boolean; is_verified: boolean };

export default function AdministrationPage() {
  const { token, user: currentUser } = useAuth();
  const queryClient = useQueryClient();
  const [hiddenCards, setHiddenCards] = useState<string[]>([]);
  const [draftSettings, setDraftSettings] = useState<AdminSettings | null>(null);
  const [selectedUserId, setSelectedUserId] = useState<string | null>(null);
  const [cveSyncJobId, setCveSyncJobId] = useState<string | null>(null);
  const [draftUser, setDraftUser] = useState<UserProfileDraft | null>(null);
  const [showCreateUser, setShowCreateUser] = useState(false);
  const [newUser, setNewUser] = useState({ username: '', email: '', full_name: '', password: '', role: 'analyst' });
  const [telegramDraft, setTelegramDraft] = useState({ enabled: false, bot_token: '', chat_id: '', event_categories: [] as string[], finding_severities: ['critical', 'high'] as string[] });

  const createUserMutation = useMutation({
    mutationFn: (payload: typeof newUser) => api.createUser(payload, token),
    onSuccess: async (created) => {
      await queryClient.invalidateQueries({ queryKey: ['admin-users'] });
      setShowCreateUser(false);
      setNewUser({ username: '', email: '', full_name: '', password: '', role: 'analyst' });
      toast.success(`User "${created.username}" created`);
    },
    onError: (error) => toast.error(error instanceof Error ? error.message : 'Failed to create user'),
  });

  const [approvalReasons, setApprovalReasons] = useState<Record<string, string>>(() => {
    try {
      const stored = sessionStorage.getItem('approvalReasons');
      return stored ? (JSON.parse(stored) as Record<string, string>) : {};
    } catch {
      return {};
    }
  });
  const [assetReasons, setAssetReasons] = useState<Record<string, string>>({});
  const [confirmDialog, setConfirmDialog] = useState<{ type: 'asset-approve' | 'asset-reject' | 'approval'; id: string; decision?: 'approved' | 'rejected' | 'more_information' } | null>(null);

  function updateApprovalReason(id: string, value: string) {
    setApprovalReasons((prev) => {
      const next = { ...prev, [id]: value };
      try { sessionStorage.setItem('approvalReasons', JSON.stringify(next)); } catch {}
      return next;
    });
  }

  const approvals = useQuery({ queryKey: ['approvals'], queryFn: () => api.approvals(undefined, token), enabled: Boolean(token) });
  const pendingAssetsQuery = useQuery({ queryKey: ['pending-assets'], queryFn: () => api.pendingAssets(token), enabled: Boolean(token) });
  const users = useQuery({ queryKey: ['admin-users'], queryFn: () => api.users(token), enabled: Boolean(token) });
  const profiles = useQuery({ queryKey: ['scan-profiles'], queryFn: () => api.scanProfiles(token), enabled: Boolean(token) });
  const settings = useQuery({ queryKey: ['admin-settings'], queryFn: () => api.adminSettings(token), enabled: Boolean(token) });
  const scannerTools = useQuery({ queryKey: ['scanner-tools'], queryFn: () => api.scannerTools(token), enabled: Boolean(token) });
  const telegram = useQuery({ queryKey: ['telegram-integration'], queryFn: () => api.telegramIntegration(token), enabled: Boolean(token && currentUser?.role === 'admin') });
  const scannerToolsHealth = useQuery({
    queryKey: ['scanner-tools-health'],
    queryFn: () => api.scannerToolsHealth(token),
    enabled: Boolean(token && currentUser?.role === 'admin'),
    refetchInterval: 30_000,
  });
  const cveStatus = useQuery({ queryKey: ['cve-sync-status'], queryFn: () => api.cveSyncStatus(token), enabled: Boolean(token), refetchInterval: cveSyncJobId ? 3_000 : 60_000 });
  const cveSyncJob = useQuery({
    queryKey: ['cve-sync-job', cveSyncJobId],
    queryFn: () => api.cveSyncJob(cveSyncJobId!, token),
    enabled: Boolean(token && cveSyncJobId),
    refetchInterval: (query) => query.state.data?.ready ? false : 2_000,
  });

  useEffect(() => {
    const job = cveSyncJob.data;
    if (!job?.ready || !cveSyncJobId) return;
    void queryClient.invalidateQueries({ queryKey: ['cve-sync-status'] });
    if (job.result?.status === 'success') toast.success(`CVE database synced: ${job.result.records_synced ?? 0} records`);
    else toast.error(job.result?.error ?? 'CVE synchronization failed');
    setCveSyncJobId(null);
  }, [cveSyncJob.data, cveSyncJobId, queryClient]);

  useEffect(() => {
    if (settings.data) setDraftSettings(settings.data);
  }, [settings.data]);

  useEffect(() => {
    if (!telegram.data) return;
    setTelegramDraft({ enabled: telegram.data.enabled, bot_token: '', chat_id: telegram.data.chat_id, event_categories: telegram.data.event_categories, finding_severities: telegram.data.finding_severities });
  }, [telegram.data]);

  useEffect(() => {
    const selected = users.data?.find((user) => user.id === selectedUserId) ?? users.data?.[0];
    if (!selected) return;
    setSelectedUserId(selected.id);
    setDraftUser({
      email: selected.email,
      username: selected.username,
      full_name: selected.full_name ?? '',
      role: selected.role,
      is_active: Boolean(selected.is_active),
      is_verified: Boolean(selected.is_verified),
    });
  }, [selectedUserId, users.data]);

  const roleMutation = useMutation({
    mutationFn: ({ userId, role }: { userId: string; role: string }) => api.updateUserRole(userId, role, token),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['admin-users'] });
      toast.success('User role updated');
    },
    onError: (error) => toast.error(error instanceof Error ? error.message : 'Unable to update role'),
  });

  const settingsMutation = useMutation({
    mutationFn: (payload: AdminSettings) => api.updateAdminSettings(payload, token),
    onSuccess: async (saved) => {
      setDraftSettings(saved);
      await queryClient.invalidateQueries({ queryKey: ['admin-settings'] });
      toast.success('Administration settings saved');
    },
    onError: (error) => toast.error(error instanceof Error ? error.message : 'Unable to save settings'),
  });

  const telegramMutation = useMutation({
    mutationFn: (payload: typeof telegramDraft) => api.updateTelegramIntegration(payload, token),
    onSuccess: async (saved: TelegramIntegration) => {
      setTelegramDraft({ enabled: saved.enabled, bot_token: '', chat_id: saved.chat_id, event_categories: saved.event_categories, finding_severities: saved.finding_severities });
      await queryClient.invalidateQueries({ queryKey: ['telegram-integration'] });
      toast.success('Telegram notification settings saved');
    },
    onError: (error) => toast.error(error instanceof Error ? error.message : 'Unable to save Telegram settings'),
  });

  const telegramTestMutation = useMutation({
    mutationFn: () => api.testTelegramIntegration(token),
    onSuccess: (result) => toast.success(`Test message sent${result.bot_username ? ` via @${result.bot_username}` : ''}`),
    onError: (error) => toast.error(error instanceof Error ? error.message : 'Telegram test failed'),
  });

  const userProfileMutation = useMutation({
    mutationFn: ({ userId, payload }: { userId: string; payload: UserProfileDraft }) => api.updateUserProfile(userId, payload, token),
    onSuccess: async (saved) => {
      setSelectedUserId(saved.id);
      await queryClient.invalidateQueries({ queryKey: ['admin-users'] });
      toast.success('User profile updated');
    },
    onError: (error) => toast.error(error instanceof Error ? error.message : 'Unable to update user profile'),
  });

  const approveAssetMutation = useMutation({
    mutationFn: (assetId: string) => api.approveAsset(assetId, token),
    onSuccess: async (_, assetId) => {
      setAssetReasons((prev) => { const next = { ...prev }; delete next[assetId]; return next; });
      await queryClient.invalidateQueries({ queryKey: ['pending-assets'] });
      toast.success('Asset approved and marked in-scope');
    },
    onError: (error) => toast.error(error instanceof Error ? error.message : 'Approval failed'),
  });

  const rejectAssetMutation = useMutation({
    mutationFn: (assetId: string) => api.rejectAsset(assetId, token),
    onSuccess: async (_, assetId) => {
      setAssetReasons((prev) => { const next = { ...prev }; delete next[assetId]; return next; });
      await queryClient.invalidateQueries({ queryKey: ['pending-assets'] });
      toast.success('Asset rejected and marked out-of-scope');
    },
    onError: (error) => toast.error(error instanceof Error ? error.message : 'Rejection failed'),
  });

  const decideApprovalMutation = useMutation({
    mutationFn: ({ id, decision, reason }: { id: string; decision: 'approved' | 'rejected' | 'more_information'; reason: string }) =>
      api.decideApproval(id, decision, reason, token),
    onSuccess: async (_, variables) => {
      await queryClient.invalidateQueries({ queryKey: ['approvals'] });
      toast.success(variables.decision === 'approved' ? 'Approved — the scan started automatically' : 'Approval decision recorded');
    },
    onError: (error) => toast.error(error instanceof Error ? error.message : 'Decision failed'),
  });

  const cveSyncMutation = useMutation({
    mutationFn: () => api.syncCveDatabase(token),
    onSuccess: (result) => {
      setCveSyncJobId(result.job_id);
      toast.success('CVE synchronization queued');
    },
    onError: (error) => toast.error(error instanceof Error ? error.message : 'CVE sync failed'),
  });

  const isAdmin = canAccess(currentUser?.role, ADMIN_ONLY);
  const isApprover = canAccess(currentUser?.role, APPROVERS);

  const userRows = users.data ?? [];
  const profileRows = profiles.data ?? [];
  const approvalRows = approvals.data ?? [];
  const pendingApprovals = approvalRows.filter((a) => a.status === 'pending');
  const pendingAssetRows = pendingAssetsQuery.data ?? [];
  const visibleSections = adminSections.filter((section) => !hiddenCards.includes(section));
  const selectedUser = userRows.find((user) => user.id === selectedUserId) ?? null;

  if (!isApprover) {
    return (
      <div className="flex flex-col items-center justify-center py-24 text-center">
        <ShieldCheck className="h-12 w-12 text-slate-300 mb-4" />
        <h2 className="text-xl font-semibold text-[#0B1F3A]">Access Denied</h2>
        <p className="mt-2 text-sm text-slate-500">You don't have permission to view the Administration page.</p>
      </div>
    );
  }

  function updateSection<Section extends keyof AdminSettings, FieldName extends keyof AdminSettings[Section]>(section: Section, field: FieldName, value: AdminSettings[Section][FieldName]) {
    setDraftSettings((current) => current ? { ...current, [section]: { ...current[section], [field]: value } } : current);
  }

  return (
    <>
      <PageHeader
        title="Administration"
        description={isAdmin ? 'Manage users, roles, scan profiles, platform policies, report templates, and operational settings.' : 'Review approval requests and asset scope decisions.'}
        actions={
          <div className="flex items-center gap-2">
            <span className="rounded-full border border-slate-200 bg-slate-50 px-3 py-1 text-xs font-semibold text-slate-600">
              {currentUser?.role === 'admin' ? 'System Administrator' : currentUser?.role === 'manager' ? 'Manager' : 'Security Team'}
            </span>
            <Button variant="outline" onClick={() => { users.refetch(); profiles.refetch(); settings.refetch(); approvals.refetch(); pendingAssetsQuery.refetch(); scannerToolsHealth.refetch(); }}>Refresh</Button>
          </div>
        }
      />
      <div className="mb-6 grid gap-4 md:grid-cols-6">
        {isAdmin && <SummaryCard label="Users" value={String(userRows.length)} />}
        {isAdmin && <SummaryCard label="Admins" value={String(userRows.filter((item) => item.role === 'admin').length)} />}
        {isAdmin && <SummaryCard label="Active Users" value={String(userRows.filter((item) => item.is_active).length)} />}
        {isAdmin && <SummaryCard label="Scan Profiles" value={String(profileRows.length)} />}
        <SummaryCard label="Pending Assets" value={String(pendingAssetRows.length)} highlight={pendingAssetRows.length > 0} />
        <SummaryCard label="Pending Approvals" value={String(pendingApprovals.length)} highlight={pendingApprovals.length > 0} />
      </div>

      <div className="grid gap-6 xl:grid-cols-2">
        {isAdmin && <Card>
          <CardHeader><div className="flex items-center justify-between gap-2"><div className="flex items-center gap-2"><Users className="h-5 w-5 text-[#155EEF]" /><h2 className="font-semibold">Users and Roles</h2></div><Button onClick={() => setShowCreateUser(true)}><Plus className="h-4 w-4" /> Create User</Button></div></CardHeader>
          <CardContent><DataTable<User> data={userRows} columns={[{ key: 'email', header: 'User', render: (user) => <div><p className="font-semibold text-[#0B1F3A]">{user.full_name ?? user.email}</p><p className="text-xs text-slate-500">{user.email}</p></div> }, { key: 'role', header: 'Role', render: (user) => <Select value={user.role} onChange={(event) => roleMutation.mutate({ userId: user.id, role: event.target.value })} disabled={roleMutation.isPending || user.id === currentUser?.id} className="min-w-48">{roles.map((role) => <option key={role} value={role}>{roleLabels[role] ?? role}</option>)}</Select> }, { key: 'active', header: 'Active', render: (user) => <StatusBadge value={user.is_active ? 'active' : 'disabled'} /> }, { key: 'profile', header: 'Profile', render: (user) => <Button variant={user.id === selectedUserId ? 'secondary' : 'outline'} onClick={() => setSelectedUserId(user.id)}>Profile</Button> }]} /></CardContent>
        </Card>}
        {isAdmin && <Card>
          <CardHeader><div className="flex items-center gap-2"><ShieldCheck className="h-5 w-5 text-[#155EEF]" /><h2 className="font-semibold">Scan Profiles</h2></div></CardHeader>
          <CardContent><DataTable<ScanProfile> data={profileRows} columns={[{ key: 'name', header: 'Profile', render: (profile) => <div><p className="font-semibold text-[#0B1F3A]">{profile.name}</p><p className="text-xs text-slate-500">{profile.description ?? 'Operational scan profile.'}</p></div> }, { key: 'category', header: 'Category', render: (profile) => profile.category }, { key: 'depth', header: 'Depth', render: (profile) => profile.depth }, { key: 'run_policy', header: 'Run Policy', render: () => <StatusBadge value="standard" /> }]} /></CardContent>
        </Card>}
      </div>

      <Card className="mt-6">
        <CardHeader>
          <div className="flex items-center gap-2">
            <ShieldCheck className="h-5 w-5 text-[#155EEF]" />
            <h2 className="font-semibold">Asset Review Queue</h2>
            {pendingAssetRows.length > 0 && <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-semibold text-amber-700">{pendingAssetRows.length} pending</span>}
          </div>
        </CardHeader>
        <CardContent>
          {pendingAssetsQuery.isLoading ? <p className="text-sm text-slate-500">Loading pending assets...</p> : pendingAssetRows.length === 0 ? <p className="text-sm text-slate-500">No assets pending review.</p> : (
            <DataTable<Asset>
              data={pendingAssetRows}
              columns={[
                { key: 'value', header: 'Asset', render: (a) => <div><p className="font-semibold text-[#0B1F3A]">{a.value}</p><p className="text-xs text-slate-500">{a.asset_type} · {a.environment ?? 'unknown env'}</p></div> },
                { key: 'source', header: 'Source', render: (a) => <span className="capitalize">{a.source ?? '—'}</span> },
                { key: 'scope_status', header: 'Scope', render: (a) => <StatusBadge value={a.scope_status ?? 'pending_review'} /> },
                { key: 'created_at', header: 'Discovered', render: (a) => a.created_at ? new Date(a.created_at).toLocaleDateString() : '—' },
                {
                  key: 'actions', header: 'Actions', render: (a) => (
                    <div className="flex flex-col gap-1.5 min-w-[200px]">
                      <input
                        type="text"
                        placeholder="Reason (optional)"
                        value={assetReasons[a.id] ?? ''}
                        onChange={(e) => setAssetReasons((prev) => ({ ...prev, [a.id]: e.target.value }))}
                        className="rounded border border-slate-200 px-2 py-1 text-xs"
                      />
                      <div className="flex gap-1.5">
                        <button
                          type="button"
                          disabled={approveAssetMutation.isPending || rejectAssetMutation.isPending}
                          onClick={() => setConfirmDialog({ type: 'asset-approve', id: a.id })}
                          className="flex items-center gap-1 rounded bg-green-600 px-2.5 py-1 text-xs font-semibold text-white hover:bg-green-700 disabled:opacity-50"
                        ><CheckCircle className="h-3 w-3" /> Approve</button>
                        <button
                          type="button"
                          disabled={approveAssetMutation.isPending || rejectAssetMutation.isPending}
                          onClick={() => setConfirmDialog({ type: 'asset-reject', id: a.id })}
                          className="flex items-center gap-1 rounded bg-red-600 px-2.5 py-1 text-xs font-semibold text-white hover:bg-red-700 disabled:opacity-50"
                        ><XCircle className="h-3 w-3" /> Reject</button>
                      </div>
                    </div>
                  ),
                },
              ]}
            />
          )}
        </CardContent>
      </Card>

      <Card className="mt-6">
        <CardHeader><div className="flex items-center gap-2"><CheckCircle className="h-5 w-5 text-[#155EEF]" /><h2 className="font-semibold">Approval Requests</h2>{pendingApprovals.length > 0 && <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-semibold text-amber-700">{pendingApprovals.length} pending</span>}</div></CardHeader>
        <CardContent>
          {approvals.isLoading ? <p className="text-sm text-slate-500">Loading approvals...</p> : approvalRows.length === 0 ? <p className="text-sm text-slate-500">No approval requests.</p> : (
            <DataTable<Approval>
              data={approvalRows}
              columns={[
                { key: 'action', header: 'Action', render: (a) => <div><p className="font-semibold text-[#0B1F3A]">{a.action}</p><p className="text-xs text-slate-500">{a.scan_id ? `Scan ${a.scan_id.slice(0, 8)}…` : a.schedule_id ? `Schedule ${a.schedule_id.slice(0, 8)}…` : '—'}</p></div> },
                { key: 'risk_level', header: 'Risk', render: (a) => <StatusBadge value={a.risk_level} /> },
                { key: 'status', header: 'Status', render: (a) => <StatusBadge value={a.status} /> },
                { key: 'expires_at', header: 'Expires', render: (a) => a.expires_at ? new Date(a.expires_at).toLocaleDateString() : '—' },
                {
                  key: 'decision', header: 'Decision', render: (a) => a.status !== 'pending' ? <span className="text-xs text-slate-400">Decided</span> : (
                    <div className="flex flex-col gap-1.5 min-w-[200px]">
                      <input
                        type="text"
                        placeholder="Reason (optional)"
                        value={approvalReasons[a.id] ?? ''}
                        onChange={(e) => updateApprovalReason(a.id, e.target.value)}
                        className="rounded border border-slate-200 px-2 py-1 text-xs"
                      />
                      <div className="flex gap-1.5">
                        <button
                          type="button"
                          disabled={decideApprovalMutation.isPending}
                          onClick={() => setConfirmDialog({ type: 'approval', id: a.id, decision: 'approved' })}
                          className="flex items-center gap-1 rounded bg-green-600 px-2 py-1 text-xs font-semibold text-white hover:bg-green-700 disabled:opacity-50"
                        ><CheckCircle className="h-3 w-3" /> Approve</button>
                        <button
                          type="button"
                          disabled={decideApprovalMutation.isPending}
                          onClick={() => setConfirmDialog({ type: 'approval', id: a.id, decision: 'rejected' })}
                          className="flex items-center gap-1 rounded bg-red-600 px-2 py-1 text-xs font-semibold text-white hover:bg-red-700 disabled:opacity-50"
                        ><XCircle className="h-3 w-3" /> Reject</button>
                        <button
                          type="button"
                          disabled={decideApprovalMutation.isPending}
                          onClick={() => setConfirmDialog({ type: 'approval', id: a.id, decision: 'more_information' })}
                          className="rounded bg-slate-200 px-2 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-300 disabled:opacity-50"
                        >More Info</button>
                      </div>
                    </div>
                  ),
                },
              ]}
            />
          )}
        </CardContent>
      </Card>

      {isAdmin && <Card className="mt-6">
        <CardHeader><div className="flex items-center justify-between gap-3"><div className="flex items-center gap-2"><Users className="h-5 w-5 text-[#155EEF]" /><h2 className="font-semibold">User Profile</h2></div>{selectedUser ? <StatusBadge value={selectedUser.is_active ? 'active' : 'disabled'} /> : null}</div></CardHeader>
        <CardContent>
          {draftUser && selectedUser ? <div className="grid gap-4 lg:grid-cols-[1fr_280px]">
            <div className="grid gap-3 md:grid-cols-2">
              <Field label="Full name"><Input value={draftUser.full_name ?? ''} onChange={(event) => setDraftUser((current) => current ? { ...current, full_name: event.target.value } : current)} /></Field>
              <Field label="Username"><Input value={draftUser.username} onChange={(event) => setDraftUser((current) => current ? { ...current, username: event.target.value } : current)} /></Field>
              <Field label="Email"><Input type="email" value={draftUser.email} onChange={(event) => setDraftUser((current) => current ? { ...current, email: event.target.value } : current)} /></Field>
              <Field label="Role"><Select value={draftUser.role} disabled={selectedUser.id === currentUser?.id} onChange={(event) => setDraftUser((current) => current ? { ...current, role: event.target.value as User['role'] } : current)}>{roles.map((role) => <option key={role} value={role}>{roleLabels[role] ?? role}</option>)}</Select>{draftUser.role && <p className="mt-1 text-xs text-slate-500">{roleDescriptions[draftUser.role]}</p>}</Field>
              <div className="md:col-span-2"><Toggle label="Active user account" checked={draftUser.is_active} disabled={selectedUser.id === currentUser?.id} onChange={(checked) => setDraftUser((current) => current ? { ...current, is_active: checked } : current)} /></div>
              <div className="md:col-span-2"><Toggle label="Verified for sign-in" checked={draftUser.is_verified} disabled={selectedUser.id === currentUser?.id} onChange={(checked) => setDraftUser((current) => current ? { ...current, is_verified: checked } : current)} /></div>
            </div>
            <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 text-sm text-slate-600">
              <p className="font-semibold text-[#0B1F3A]">Selected Profile</p>
              <p className="mt-2">{selectedUser.full_name ?? selectedUser.email}</p>
              <p>{selectedUser.email}</p>
              <p className="mt-2">Role: <span className="font-medium text-[#0B1F3A]">{roleLabels[selectedUser.role] ?? selectedUser.role}</span></p>
              <p className="mt-1 text-xs text-slate-500">{roleDescriptions[selectedUser.role]}</p>
              {selectedUser.id === currentUser?.id ? <p className="mt-3 text-xs">Current admin account cannot be disabled or demoted.</p> : null}
              <Button className="mt-4 w-full" disabled={userProfileMutation.isPending} onClick={() => selectedUserId && userProfileMutation.mutate({ userId: selectedUserId, payload: draftUser })}>{userProfileMutation.isPending ? 'Saving...' : 'Save User Profile'}</Button>
            </div>
          </div> : <p className="text-sm text-slate-600">No user profile selected.</p>}
        </CardContent>
      </Card>}

      {isAdmin && <><div className="mt-6 flex items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold text-[#0B1F3A]">Administrative Feature Controls</h2>
          <p className="text-sm text-slate-600">These settings are saved to the platform audit trail and reloaded for administrators.</p>
        </div>
        <Button disabled={!draftSettings || settingsMutation.isPending} onClick={() => draftSettings && settingsMutation.mutate(draftSettings)}>{settingsMutation.isPending ? 'Saving...' : 'Save Settings'}</Button>
      </div>

      {settings.isLoading ? <Card className="mt-4 p-5 text-sm text-slate-600">Loading administration settings...</Card> : null}
      {draftSettings ? <div className="mt-4 grid gap-4 lg:grid-cols-2">
        {visibleSections.includes('Tool Policies') ? <FeatureCard title="Tool Policies" icon={<SlidersHorizontal className="h-5 w-5 text-[#155EEF]" />} onClose={() => setHiddenCards((current) => [...current, 'Tool Policies'])}>
          <Toggle label="Safe active checks" checked={draftSettings.tool_policies.safe_active_checks} onChange={(value) => updateSection('tool_policies', 'safe_active_checks', value)} />
          <Toggle label="Allow deep scans" checked={draftSettings.tool_policies.allow_deep_scans} onChange={(value) => updateSection('tool_policies', 'allow_deep_scans', value)} />
          <Field label="Max parallel scans"><Input type="number" min={1} value={draftSettings.tool_policies.max_parallel_scans} onChange={(event) => updateSection('tool_policies', 'max_parallel_scans', Number(event.target.value))} /></Field>
          <Field label="Request timeout seconds"><Input type="number" min={5} value={draftSettings.tool_policies.request_timeout_seconds} onChange={(event) => updateSection('tool_policies', 'request_timeout_seconds', Number(event.target.value))} /></Field>
          <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <p className="font-semibold text-[#0B1F3A]">Scanner Worker &amp; Tool Health</p>
                <p className="mt-1 text-xs text-slate-500">Live availability from the worker that executes scans. Refreshes every 30 seconds.</p>
              </div>
              <div className="flex items-center gap-2">
                <StatusBadge value={scannerToolsHealth.data?.worker_status ?? (scannerToolsHealth.isLoading ? 'checking' : 'offline')} />
                <Button variant="outline" disabled={scannerToolsHealth.isFetching} onClick={() => scannerToolsHealth.refetch()}>
                  <RefreshCw className={`h-4 w-4 ${scannerToolsHealth.isFetching ? 'animate-spin' : ''}`} /> Refresh
                </Button>
              </div>
            </div>
            <div className="mt-3 grid grid-cols-3 gap-2 text-center text-xs">
              <ToolHealthMetric label="Registered" value={scannerToolsHealth.data?.total ?? scannerTools.data?.length ?? 0} />
              <ToolHealthMetric label="Ready" value={scannerToolsHealth.data?.available ?? 0} tone="ready" />
              <ToolHealthMetric label="Missing" value={scannerToolsHealth.data?.missing ?? 0} tone={scannerToolsHealth.data?.missing ? 'missing' : 'neutral'} />
            </div>
            {scannerToolsHealth.data?.worker_status === 'offline' ? <div className="mt-3 flex gap-2 rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-800"><AlertTriangle className="h-4 w-4 shrink-0" />The scan worker did not answer. Tool availability cannot be confirmed until it is online.</div> : null}
            <div className="mt-3 max-h-80 space-y-2 overflow-y-auto pr-1">
              {(scannerToolsHealth.data?.tools ?? []).map((tool) => <div key={tool.id} className="flex items-start justify-between gap-3 rounded-lg border border-slate-200 bg-white p-3">
                <div className="min-w-0"><p className="text-sm font-semibold text-[#0B1F3A]">{tool.name}</p><p className="text-xs text-slate-500">{tool.category} · {tool.purpose}</p>{tool.runtime_requirement ? <p className="mt-1 text-xs text-amber-700">Runtime: {tool.runtime_requirement}</p> : null}</div>
                <StatusBadge value={tool.status} />
              </div>)}
            </div>
            {scannerToolsHealth.data?.checked_at ? <p className="mt-3 text-xs text-slate-500">Last checked: {new Date(scannerToolsHealth.data.checked_at).toLocaleString()}</p> : null}
          </div>
          <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
            <div className="flex items-start justify-between gap-3"><div><p className="flex items-center gap-2 font-semibold text-[#0B1F3A]"><Database className="h-4 w-4 text-[#155EEF]" /> CVE Database Sync</p><p className="mt-1 text-xs text-slate-500">{cveStatus.data?.total_records ?? 0} CVE records. Last success: {cveStatus.data?.last_success_at ? new Date(cveStatus.data.last_success_at).toLocaleString() : 'Never'}</p>{cveStatus.data?.is_stale ? <p className="mt-1 text-xs text-amber-700">CVE intelligence is stale.</p> : null}{cveStatus.data?.error ? <p className="mt-1 text-xs text-red-600">{cveStatus.data.error}</p> : null}</div><StatusBadge value={cveSyncJobId ? 'running' : cveStatus.data?.status ?? 'unknown'} /></div>
            <Button className="mt-3 w-full" variant="secondary" disabled={cveSyncMutation.isPending || Boolean(cveSyncJobId) || cveStatus.data?.status === 'running'} onClick={() => cveSyncMutation.mutate()}>{cveSyncJobId ? 'Syncing CVEs...' : cveSyncMutation.isPending ? 'Queueing sync...' : 'Sync CVE Database'}</Button>
          </div>
        </FeatureCard> : null}

        {visibleSections.includes('Safety Policies') ? <FeatureCard title="Safety Policies" icon={<Lock className="h-5 w-5 text-[#155EEF]" />} onClose={() => setHiddenCards((current) => [...current, 'Safety Policies'])}>
          <div className="grid gap-3 sm:grid-cols-2"><Field label="Testing window start"><Input type="time" value={draftSettings.safety_policies.allowed_testing_window_start} onChange={(event) => updateSection('safety_policies', 'allowed_testing_window_start', event.target.value)} /></Field><Field label="Testing window end"><Input type="time" value={draftSettings.safety_policies.allowed_testing_window_end} onChange={(event) => updateSection('safety_policies', 'allowed_testing_window_end', event.target.value)} /></Field></div>
          <Field label="Rate limit per minute"><Input type="number" min={1} value={draftSettings.safety_policies.rate_limit_per_minute} onChange={(event) => updateSection('safety_policies', 'rate_limit_per_minute', Number(event.target.value))} /></Field>
          <Toggle label="Destructive tests enabled" checked={draftSettings.safety_policies.destructive_tests_enabled} onChange={(value) => updateSection('safety_policies', 'destructive_tests_enabled', value)} />
        </FeatureCard> : null}

        {visibleSections.includes('Report Templates') ? <FeatureCard title="Report Templates" icon={<FileText className="h-5 w-5 text-[#155EEF]" />} onClose={() => setHiddenCards((current) => [...current, 'Report Templates'])}>
          <Field label="Default template"><Select value={draftSettings.report_templates.default_template} onChange={(event) => updateSection('report_templates', 'default_template', event.target.value)}><option value="executive">Executive</option><option value="technical">Technical</option><option value="compliance">Compliance</option></Select></Field>
          <Toggle label="Include evidence gallery" checked={draftSettings.report_templates.include_evidence_gallery} onChange={(value) => updateSection('report_templates', 'include_evidence_gallery', value)} />
          <Toggle label="Include CVSS vectors" checked={draftSettings.report_templates.include_cvss_vectors} onChange={(value) => updateSection('report_templates', 'include_cvss_vectors', value)} />
          <Toggle label="Show scanner names" checked={draftSettings.report_templates.show_scanner_names} onChange={(value) => updateSection('report_templates', 'show_scanner_names', value)} disabled />
        </FeatureCard> : null}

        {visibleSections.includes('Platform Settings') ? <FeatureCard title="Platform Settings" icon={<Settings className="h-5 w-5 text-[#155EEF]" />} onClose={() => setHiddenCards((current) => [...current, 'Platform Settings'])}>
          <Field label="Organization name"><Input value={draftSettings.platform_settings.organization_name} onChange={(event) => updateSection('platform_settings', 'organization_name', event.target.value)} /></Field>
          <Field label="Default environment"><Select value={draftSettings.platform_settings.default_environment} onChange={(event) => updateSection('platform_settings', 'default_environment', event.target.value)}><option value="testing">Testing</option><option value="staging">Staging</option><option value="production">Production</option></Select></Field>
          <Field label="Notification retention days"><Input type="number" min={1} value={draftSettings.platform_settings.notification_retention_days} onChange={(event) => updateSection('platform_settings', 'notification_retention_days', Number(event.target.value))} /></Field>
          <Field label="Session timeout minutes"><Input type="number" min={5} value={draftSettings.platform_settings.session_timeout_minutes} onChange={(event) => updateSection('platform_settings', 'session_timeout_minutes', Number(event.target.value))} /></Field>
        </FeatureCard> : null}

        {visibleSections.includes('Telegram Notifications') ? <FeatureCard title="Telegram Notifications" icon={<Bot className="h-5 w-5 text-[#229ED9]" />} onClose={() => setHiddenCards((current) => [...current, 'Telegram Notifications'])}>
          <div className="flex items-start justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50 p-3 dark:border-[#2A394D] dark:bg-[#101927]">
            <div><p className="font-semibold text-[#0B1F3A] dark:text-slate-100">Activity alerts</p><p className="mt-1 text-xs text-slate-500">Send selected platform activity to a Telegram chat every 30 seconds.</p></div>
            <StatusBadge value={telegramDraft.enabled ? 'active' : telegram.data?.configured ? 'configured' : 'not configured'} />
          </div>
          <Toggle label="Enable Telegram notifications" checked={telegramDraft.enabled} onChange={(enabled) => setTelegramDraft((current) => ({ ...current, enabled }))} />
          <Field label="Bot token">
            <Input type="password" autoComplete="new-password" value={telegramDraft.bot_token} onChange={(event) => setTelegramDraft((current) => ({ ...current, bot_token: event.target.value }))} placeholder={telegram.data?.configured ? 'Token saved — enter a new token to replace it' : 'Paste token from @BotFather'} />
            <p className="mt-1 text-xs text-slate-500">Encrypted on the server and never returned to the browser.</p>
          </Field>
          <Field label="Chat ID or channel username">
            <Input value={telegramDraft.chat_id} onChange={(event) => setTelegramDraft((current) => ({ ...current, chat_id: event.target.value }))} placeholder="-1001234567890 or @security_alerts" />
          </Field>
          <div>
            <p className="mb-2 text-sm font-medium text-[#102033] dark:text-slate-100">Activity categories</p>
            <div className="grid gap-2 sm:grid-cols-2">
              {telegramCategories.map(([value, label]) => <label key={value} className="flex cursor-pointer items-center gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm dark:border-[#2A394D] dark:bg-[#131E2D]"><input type="checkbox" checked={telegramDraft.event_categories.includes(value)} onChange={(event) => setTelegramDraft((current) => ({ ...current, event_categories: event.target.checked ? [...current.event_categories, value] : current.event_categories.filter((item) => item !== value) }))} /><span>{label}</span></label>)}
            </div>
          </div>
          <div>
            <p className="mb-2 text-sm font-medium text-[#102033] dark:text-slate-100">Finding severities for triage alerts</p>
            <div className="grid gap-2 sm:grid-cols-3">
              {telegramFindingSeverities.map(([value, label]) => <label key={value} className="flex cursor-pointer items-center gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm dark:border-[#2A394D] dark:bg-[#131E2D]"><input type="checkbox" checked={telegramDraft.finding_severities.includes(value)} onChange={(event) => setTelegramDraft((current) => ({ ...current, finding_severities: event.target.checked ? [...current.finding_severities, value] : current.finding_severities.filter((item) => item !== value) }))} /><span>{label}</span></label>)}
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button onClick={() => telegramMutation.mutate(telegramDraft)} disabled={telegramMutation.isPending || !telegramDraft.chat_id.trim() || !telegramDraft.event_categories.length || !telegramDraft.finding_severities.length}>{telegramMutation.isPending ? 'Saving...' : 'Save Telegram'}</Button>
            <Button variant="outline" onClick={() => telegramTestMutation.mutate()} disabled={telegramTestMutation.isPending || !telegram.data?.configured || !telegram.data?.chat_id}>{telegramTestMutation.isPending ? 'Sending...' : 'Send Test Message'}</Button>
          </div>
          <p className="text-xs text-slate-500">Create a bot with @BotFather, add it to the target group or channel, then save and send a test message.</p>
        </FeatureCard> : null}
      </div> : null}

      {hiddenCards.length ? <Button className="mt-4" variant="outline" onClick={() => setHiddenCards([])}>Show Closed Cards</Button> : null}
      </>}

      {showCreateUser && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40">
          <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-6 shadow-xl">
            <div className="flex items-center justify-between mb-4">
              <h3 className="font-semibold text-[#0B1F3A]">Create New User</h3>
              <button type="button" onClick={() => setShowCreateUser(false)} className="rounded-full border border-slate-200 p-1 text-slate-500 hover:bg-slate-50"><X className="h-4 w-4" /></button>
            </div>
            <div className="space-y-3">
              <Field label="Full name"><Input value={newUser.full_name} onChange={(e) => setNewUser((p) => ({ ...p, full_name: e.target.value }))} placeholder="Jane Smith" /></Field>
              <Field label="Username"><Input value={newUser.username} onChange={(e) => setNewUser((p) => ({ ...p, username: e.target.value }))} placeholder="jsmith" /></Field>
              <Field label="Email"><Input type="email" value={newUser.email} onChange={(e) => setNewUser((p) => ({ ...p, email: e.target.value }))} placeholder="jane@example.com" /></Field>
              <Field label="Password"><Input type="password" value={newUser.password} onChange={(e) => setNewUser((p) => ({ ...p, password: e.target.value }))} placeholder="Min 12 characters" /></Field>
              <Field label="Role">
                <Select value={newUser.role} onChange={(e) => setNewUser((p) => ({ ...p, role: e.target.value }))}>
                  {roles.map((r) => <option key={r} value={r}>{roleLabels[r] ?? r}</option>)}
                </Select>
                <p className="mt-1 text-xs text-slate-500">{roleDescriptions[newUser.role]}</p>
              </Field>
            </div>
            <div className="mt-5 flex justify-end gap-2">
              <Button variant="outline" onClick={() => setShowCreateUser(false)}>Cancel</Button>
              <Button
                disabled={createUserMutation.isPending || !newUser.username || !newUser.email || !newUser.password}
                onClick={() => createUserMutation.mutate(newUser)}
              >{createUserMutation.isPending ? 'Creating...' : 'Create User'}</Button>
            </div>
          </div>
        </div>
      )}

      {confirmDialog && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40">
          <div className="w-full max-w-sm rounded-xl border border-slate-200 bg-white p-6 shadow-xl">
            <h3 className="font-semibold text-[#0B1F3A]">Confirm action</h3>
            <p className="mt-2 text-sm text-slate-600">
              {confirmDialog.type === 'asset-approve' && 'Approve this asset and mark it in-scope?'}
              {confirmDialog.type === 'asset-reject' && 'Reject this asset and mark it out-of-scope?'}
              {confirmDialog.type === 'approval' && confirmDialog.decision === 'approved' && 'Approve this request?'}
              {confirmDialog.type === 'approval' && confirmDialog.decision === 'rejected' && 'Reject this request?'}
              {confirmDialog.type === 'approval' && confirmDialog.decision === 'more_information' && 'Request more information?'}
            </p>
            <div className="mt-4 flex justify-end gap-2">
              <Button variant="outline" onClick={() => setConfirmDialog(null)}>Cancel</Button>
              <Button
                onClick={() => {
                  const { type, id, decision } = confirmDialog;
                  if (type === 'asset-approve') approveAssetMutation.mutate(id);
                  else if (type === 'asset-reject') rejectAssetMutation.mutate(id);
                  else if (type === 'approval' && decision) decideApprovalMutation.mutate({ id, decision, reason: approvalReasons[id] ?? '' });
                  setConfirmDialog(null);
                }}
              >Confirm</Button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}

function SummaryCard({ label, value, highlight = false }: { label: string; value: string; highlight?: boolean }) {
  return <Card className={`p-4 ${highlight ? 'border-amber-300 bg-amber-50' : ''}`}><p className="text-sm text-slate-600">{label}</p><p className={`mt-2 text-3xl font-bold ${highlight ? 'text-amber-700' : 'text-[#0B1F3A]'}`}>{value}</p></Card>;
}

function ToolHealthMetric({ label, value, tone = 'neutral' }: { label: string; value: number; tone?: 'neutral' | 'ready' | 'missing' }) {
  const toneClass = tone === 'ready' ? 'border-green-200 bg-green-50 text-green-700' : tone === 'missing' ? 'border-red-200 bg-red-50 text-red-700' : 'border-slate-200 bg-white text-[#0B1F3A]';
  return <div className={`rounded-lg border p-2 ${toneClass}`}><p className="text-lg font-bold">{value}</p><p className="text-[11px] font-medium">{label}</p></div>;
}

function FeatureCard({ title, icon, onClose, children }: { title: string; icon: React.ReactNode; onClose: () => void; children: React.ReactNode }) {
  return <Card className="relative p-5"><button type="button" onClick={onClose} className="absolute right-3 top-3 rounded-full border border-slate-200 bg-white p-1 text-slate-500 hover:bg-slate-50" aria-label={`Close ${title}`}><X className="h-4 w-4" /></button><div className="mb-4 flex items-center gap-2 pr-8">{icon}<h3 className="font-semibold text-[#0B1F3A]">{title}</h3></div><div className="space-y-3">{children}</div></Card>;
}

function Toggle({ label, checked, onChange, disabled = false }: { label: string; checked: boolean; onChange: (checked: boolean) => void; disabled?: boolean }) {
  return <label className="flex items-center justify-between gap-3 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm font-medium text-[#0B1F3A]"><span>{label}</span><input type="checkbox" checked={checked} disabled={disabled} onChange={(event) => onChange(event.target.checked)} className="h-4 w-4 accent-[#155EEF]" /></label>;
}
