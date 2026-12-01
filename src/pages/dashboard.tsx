import { useGetDashboardSummary, useGetDashboardMonthlyGoal, useGetDashboardAccountables, getGetDashboardSummaryQueryKey } from '@/api/client';
import { refreshFromZoho, ensureResubmissionCounts, resubmissionCountsReady, resubmissionProgress, summaryForAccountable } from '@/lib/claims-store';
import { describeError } from '@/lib/zoho-response';
import { useQueryClient } from '@tanstack/react-query';
import { flushSync } from 'react-dom';
import { TrendingUp, RefreshCw, AlertCircle, ChevronDown, ChevronRight } from 'lucide-react';
import { Progress } from '@/components/ui/progress';
import { Skeleton } from '@/components/ui/skeleton';
import { Button } from '@/components/ui/button';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { useLocation } from 'wouter';
import { useState, useEffect, useMemo } from 'react';
import { useZohoUser } from '@/hooks/useZohoUser';
import { Avatar, AvatarFallback } from '@/components/ui/avatar';
import { useToast } from '@/hooks/use-toast';

function getInitials(name: string): string {
  return name.split(' ').filter(Boolean).map(n => n[0]).slice(0, 2).join('').toUpperCase();
}

// ── Stage config ───────────────────────────────────────────────────────────────

const STAGE_CONFIG: Record<string, { border: string; bg: string; badge: string; dot: string }> = {
  Unsent:        { border: 'border-l-slate-400',   bg: 'bg-slate-50',   badge: 'bg-slate-100 text-slate-700',   dot: 'bg-slate-400'   },
  Sent:          { border: 'border-l-blue-500',    bg: 'bg-blue-50/50', badge: 'bg-blue-100 text-blue-700',    dot: 'bg-blue-500'    },
  Acknowledged:  { border: 'border-l-violet-500',  bg: 'bg-violet-50/50',badge:'bg-violet-100 text-violet-700', dot: 'bg-violet-500'  },
  Approved:      { border: 'border-l-emerald-500', bg: 'bg-emerald-50/50',badge:'bg-emerald-100 text-emerald-700',dot:'bg-emerald-500'},
  'Pending Close':{ border: 'border-l-amber-500',  bg: 'bg-amber-50/50', badge: 'bg-amber-100 text-amber-700',  dot: 'bg-amber-500'   },
  Declined:      { border: 'border-l-red-500',     bg: 'bg-red-50/50',  badge: 'bg-red-100 text-red-700',      dot: 'bg-red-500'     },
  Resubmitted:   { border: 'border-l-orange-500',  bg: 'bg-orange-50/50',badge:'bg-orange-100 text-orange-700', dot: 'bg-orange-500'  },
};

const AGING_CONFIG = {
  new:          { label: 'New',     color: 'bg-emerald-500', text: 'text-emerald-700', ring: 'ring-emerald-200' },
  five_days:    { label: '5 Days',  color: 'bg-yellow-400',  text: 'text-yellow-700',  ring: 'ring-yellow-200'  },
  fifteen_days: { label: '15 Days', color: 'bg-orange-500',  text: 'text-orange-700',  ring: 'ring-orange-200'  },
  thirty_days:  { label: '30+ Days',color: 'bg-red-500',     text: 'text-red-700',     ring: 'ring-red-200'     },
} as const;

// ── Sub-components ─────────────────────────────────────────────────────────────

interface AmountSplit {
  underCount: number;
  underAmount: number;
  overCount: number;
  overAmount: number;
}

interface AgingGroup {
  new: number; newAmount: number;
  fiveDays: number; fiveDaysAmount: number;
  fifteenDays: number; fifteenDaysAmount: number;
  thirtyDays: number; thirtyDaysAmount: number;
  total: number; amount: number;
  under10kCount?: number;
  under10kAmount?: number;
  over10kCount?: number;
  over10kAmount?: number;
  newSplit?: AmountSplit;
  fiveDaysSplit?: AmountSplit;
  fifteenDaysSplit?: AmountSplit;
  thirtyDaysSplit?: AmountSplit;
  resubmittedOnce?: number;
  resubmittedOnceAmount?: number;
  resubmittedOnceSplit?: AmountSplit;
  resubmittedTwice?: number;
  resubmittedTwiceAmount?: number;
  resubmittedTwiceSplit?: AmountSplit;
  resubmittedThreeOrMore?: number;
  resubmittedThreeOrMoreAmount?: number;
  resubmittedThreeOrMoreSplit?: AmountSplit;
}

function BucketAmounts({ amount, split }: { amount: number; split?: AmountSplit }) {
  return (
    <div className="grid shrink-0 grid-cols-[auto_auto] items-baseline gap-x-3 gap-y-0.5 text-[11px] leading-tight tabular-nums">
      <span />
      <span className="text-right text-xs font-medium text-foreground">{formatUSD(amount)}</span>
      <span className="text-muted-foreground whitespace-nowrap">Under $10K</span>
      <span className="text-right text-foreground">{formatUSD(split?.underAmount ?? 0)}</span>
      <span className="text-muted-foreground whitespace-nowrap">$10K+</span>
      <span className="text-right text-foreground">{formatUSD(split?.overAmount ?? 0)}</span>
    </div>
  );
}

function formatUSD(amount: number): string {
  if (amount >= 1_000_000) return `$${(amount / 1_000_000).toFixed(1)}M`;
  if (amount >= 1_000) return `$${(amount / 1_000).toFixed(0)}K`;
  return new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 }).format(amount);
}

function AgingBar({ group }: { group: AgingGroup }) {
  const total = group.total || 1;
  const segments = [
    { key: 'new' as const, count: group.new },
    { key: 'five_days' as const, count: group.fiveDays },
    { key: 'fifteen_days' as const, count: group.fifteenDays },
    { key: 'thirty_days' as const, count: group.thirtyDays },
  ].filter(s => s.count > 0);
  if (segments.length === 0) return null;
  return (
    <div className="flex gap-0.5 h-1.5 rounded-full overflow-hidden w-28">
      {segments.map(({ key, count }) => (
        <div key={key} className={`${AGING_CONFIG[key].color} transition-all`}
          style={{ width: `${(count / total) * 100}%` }}
          title={`${AGING_CONFIG[key].label}: ${count}`} />
      ))}
    </div>
  );
}

function StageAccordion({ stage, group, accountable }: { stage: string; group: AgingGroup; accountable?: string }) {
  const [open, setOpen] = useState(false);
  const [historyState, setHistoryState] = useState<'idle' | 'loading' | 'ready'>('idle');
  const [historyError, setHistoryError] = useState<string | null>(null);
  const [historyProgress, setHistoryProgress] = useState('');
  const cfg = STAGE_CONFIG[stage] ?? STAGE_CONFIG.Unsent;
  const [, navigate] = useLocation();
  const queryClient = useQueryClient();

  const stageUrl = `/deals?claimStage=${encodeURIComponent(stage)}${accountable ? `&accountable=${encodeURIComponent(accountable)}` : ''}`;
  const agingUrl = (agingKey: string) => `/deals?claimStage=${encodeURIComponent(stage)}&aging=${agingKey}${accountable ? `&accountable=${encodeURIComponent(accountable)}` : ''}`;

  useEffect(() => {
    if (!open || stage !== 'Resubmitted') return;
    if (resubmissionCountsReady()) {
      setHistoryState('ready');
      setHistoryError(null);
      return;
    }
    let cancelled = false;
    setHistoryState('loading');
    setHistoryError(null);
    ensureResubmissionCounts()
      .then(async () => {
        if (cancelled) return;
        await queryClient.invalidateQueries({ queryKey: ['/dashboard/summary'] });
        if (!cancelled) setHistoryState('ready');
      })
      .catch((loadError: unknown) => {
        if (cancelled) return;
        setHistoryError(describeError(loadError));
        setHistoryState('ready');
      });
    return () => {
      cancelled = true;
    };
  }, [open, stage, queryClient]);

  useEffect(() => {
    if (historyState !== 'loading') return;
    const timer = window.setInterval(() => setHistoryProgress(resubmissionProgress()), 400);
    return () => window.clearInterval(timer);
  }, [historyState]);

  const resubmitUrl = (bucket: string) => `/deals?claimStage=${encodeURIComponent(stage)}&resubmissions=${bucket}${accountable ? `&accountable=${encodeURIComponent(accountable)}` : ''}`;
  const AGING_ROWS: { label: string; key: keyof typeof AGING_CONFIG; count: number; amount: number; split?: AmountSplit }[] = [
    { label: 'New (≤5 days)',         key: 'new',          count: group.new,         amount: group.newAmount,         split: group.newSplit },
    { label: 'No response – 5 days',  key: 'five_days',    count: group.fiveDays,    amount: group.fiveDaysAmount,    split: group.fiveDaysSplit },
    { label: 'No response – 15 days', key: 'fifteen_days', count: group.fifteenDays, amount: group.fifteenDaysAmount, split: group.fifteenDaysSplit },
    { label: 'No response – 30+ days',key: 'thirty_days',  count: group.thirtyDays,  amount: group.thirtyDaysAmount,  split: group.thirtyDaysSplit },
  ];

  return (
    <div className={`rounded-xl border border-border/60 bg-white shadow-sm overflow-hidden border-l-4 ${cfg.border}`}>
      {/* Header */}
      <div className="flex items-start gap-3 px-4 py-3 border-b border-border/40">
        <button
          onClick={() => setOpen(o => !o)}
          className="mt-1 flex-shrink-0 text-muted-foreground hover:text-foreground transition-colors"
          aria-label={open ? 'Collapse' : 'Expand'}
        >
          {open ? <ChevronDown className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />}
        </button>
        <div className={`mt-1.5 w-2.5 h-2.5 rounded-full flex-shrink-0 ${cfg.dot}`} />
        <button onClick={() => navigate(stageUrl)} className="mt-0.5 flex-1 min-w-0 text-left">
          <span className="font-semibold text-sm text-foreground hover:underline cursor-pointer">{stage}</span>
        </button>
        {!open && <div className="mt-2"><AgingBar group={group} /></div>}
        <div className="grid shrink-0 grid-cols-[auto_auto] items-baseline gap-x-3 gap-y-0.5 text-[11px] leading-tight tabular-nums">
          <span />
          <span className="text-right text-xs font-medium text-foreground">{formatUSD(group.amount ?? 0)}</span>
          <span className="text-muted-foreground whitespace-nowrap">Under $10K</span>
          <span className="text-right text-foreground">{formatUSD(group.under10kAmount ?? 0)}</span>
          <span className="text-muted-foreground whitespace-nowrap">$10K+</span>
          <span className="text-right text-foreground">{formatUSD(group.over10kAmount ?? 0)}</span>
        </div>
        <button onClick={() => navigate(stageUrl)} className="mt-0.5">
          <span className={`text-sm font-bold tabular-nums px-3 py-1 rounded-lg cursor-pointer hover:brightness-95 transition-all ${cfg.badge}`}>
            {group.total.toLocaleString()}
          </span>
        </button>
      </div>

      {/* Aging rows */}
      {open && (
        <div className="bg-black/[0.01]">
          {AGING_ROWS.map((row) => {
            const acfg = AGING_CONFIG[row.key];
            return (
              <button key={row.key} onClick={() => navigate(agingUrl(row.key))} className="w-full text-left border-b border-black/5">
                <div className="flex items-center gap-3 px-4 py-2 hover:bg-black/5 transition-colors cursor-pointer">
                  <div className="w-4 flex-shrink-0" />
                  <div className={`w-2 h-2 rounded-full flex-shrink-0 ${acfg.color}`} />
                  <span className="flex-1 text-sm text-muted-foreground">{row.label}</span>
                  <BucketAmounts amount={row.amount} split={row.split} />
                  <span className={`text-sm font-semibold tabular-nums px-2 py-0.5 rounded-full ring-1 ${acfg.ring} ${acfg.text} bg-white`}>
                    {row.count.toLocaleString()}
                  </span>
                </div>
              </button>
            );
          })}
          {stage === 'Resubmitted' && historyState === 'loading' && (
            <div className="px-4 py-2 text-sm text-muted-foreground border-t border-black/5">{historyProgress || 'Counting resubmittals…'}</div>
          )}
          {stage === 'Resubmitted' && historyError && (
            <div className="px-4 py-2 text-sm text-red-600 border-t border-black/5">{historyError}</div>
          )}
          {stage === 'Resubmitted' && historyState === 'ready' && !historyError && (
            [
              { label: 'Resubmitted once', key: 'once', count: group.resubmittedOnce ?? 0, amount: group.resubmittedOnceAmount ?? 0, split: group.resubmittedOnceSplit },
              { label: 'Resubmitted twice', key: 'twice', count: group.resubmittedTwice ?? 0, amount: group.resubmittedTwiceAmount ?? 0, split: group.resubmittedTwiceSplit },
              { label: 'Resubmitted three times and more', key: 'three_or_more', count: group.resubmittedThreeOrMore ?? 0, amount: group.resubmittedThreeOrMoreAmount ?? 0, split: group.resubmittedThreeOrMoreSplit },
            ].map((row, i, rows) => (
              <button key={row.key} onClick={() => navigate(resubmitUrl(row.key))} className="w-full text-left">
                <div className={`flex items-center gap-3 px-4 py-2 hover:bg-black/5 transition-colors cursor-pointer ${i < rows.length - 1 ? 'border-b border-black/5' : ''}`}>
                  <div className="w-4 flex-shrink-0" />
                  <div className="w-2 h-2 rounded-full flex-shrink-0 bg-orange-500" />
                  <span className="flex-1 text-sm text-muted-foreground">{row.label}</span>
                  <BucketAmounts amount={row.amount} split={row.split} />
                  <span className="text-sm font-semibold tabular-nums px-2 py-0.5 rounded-full ring-1 ring-orange-200 text-orange-700 bg-white">
                    {row.count.toLocaleString()}
                  </span>
                </div>
              </button>
            ))
          )}
        </div>
      )}
    </div>
  );
}

function KpiTile({ label, value, sub, color }: { label: string; value: string | number; sub?: string; color: string }) {
  return (
    <div className={`rounded-xl border border-border/60 bg-white shadow-sm px-5 py-4 flex flex-col gap-1 border-l-4 ${color}`}>
      <p className="text-xs font-medium text-muted-foreground uppercase tracking-wide">{label}</p>
      <p className="text-2xl font-bold tabular-nums text-foreground">{typeof value === 'number' ? value.toLocaleString() : value}</p>
      {sub && <p className="text-xs text-muted-foreground">{sub}</p>}
    </div>
  );
}

// ── Helpers ────────────────────────────────────────────────────────────────────

function formatRelativeTime(isoString: string | null | undefined): string {
  if (!isoString) return 'never';
  const diffMs = Date.now() - new Date(isoString).getTime();
  if (diffMs < 0) return 'just now';
  const diffSec = Math.floor(diffMs / 1000);
  if (diffSec < 60) return 'just now';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin === 1) return '1 minute ago';
  if (diffMin < 60) return `${diffMin} minutes ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr === 1) return '1 hour ago';
  return `${diffHr} hours ago`;
}

// ── Main component ─────────────────────────────────────────────────────────────

export default function Dashboard() {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [refreshError, setRefreshError] = useState<string | null>(null);
  const [, setTick] = useState(0);
  const [accountable, setAccountable] = useState<string | undefined>(undefined);

  // Re-render every minute so the "last synced X minutes ago" label stays current
  useEffect(() => {
    const id = setInterval(() => setTick(t => t + 1), 60_000);
    return () => clearInterval(id);
  }, []);

  const { data: accountables } = useGetDashboardAccountables();
  const { user: zohoUser } = useZohoUser();

  // Only these two profiles are locked to their own name — everyone else sees all claims.
  const LOCKED_PROFILES = [
    'CRM and Auditor',
    'Carrier Management Analyst',
  ];
  const isLocked = zohoUser?.profile != null && LOCKED_PROFILES.includes(zohoUser.profile);

  // Auto-select the logged-in Zoho user as the accountable filter.
  // For locked profiles (Analyst), force it on every render so it can't drift.
  useEffect(() => {
    if (!zohoUser || !accountables) return;
    const match = accountables.find(
      (name) => name.toLowerCase() === zohoUser.fullName.toLowerCase()
    );
    if (isLocked) {
      // Always enforce — analyst cannot change the filter
      setAccountable(match ?? zohoUser.fullName);
    } else if (accountable === undefined && match) {
      // Privileged: only pre-select once on first load
      setAccountable(match);
    }
  }, [zohoUser, accountables, isLocked]);

  // Persist the full summary so reopening the widget shows numbers immediately.
  // Accountable is applied in memory from that same payload.
  const SESSION_KEY = "dashboard_summary__all";
  const cachedSummary = (() => {
    try {
      const saved = JSON.parse(localStorage.getItem(SESSION_KEY) ?? 'null');
      if (!saved || typeof saved !== 'object') return null;
      return { ...saved, error: null };
    } catch {
      return null;
    }
  })();

  const { data: loadedSummary, isLoading: summaryLoading } = useGetDashboardSummary(undefined, {
    query: {
      initialData: cachedSummary ?? undefined,
      initialDataUpdatedAt: cachedSummary ? Date.now() - 60_000 : 0,
      refetchInterval: (query) => {
        const data = query.state.data as { cacheReady?: boolean; refreshing?: boolean } | undefined;
        return data?.cacheReady === false || data?.refreshing === true ? 2_000 : 5 * 60_000;
      },
    }
  });
  const summary = useMemo(
    () => summaryForAccountable(accountable) ?? loadedSummary,
    [accountable, loadedSummary],
  );

  // Save to sessionStorage whenever we get a fully-ready response
  useEffect(() => {
    if (loadedSummary?.cacheReady === true) {
      try { localStorage.setItem(SESSION_KEY, JSON.stringify({ ...loadedSummary, error: null })); } catch { /* ignore */ }
    }
  }, [loadedSummary, SESSION_KEY]);
  const { data: monthlyGoal, isLoading: goalLoading } = useGetDashboardMonthlyGoal(
    { query: { refetchInterval: 5 * 60_000 } }
  );

  const serverRefreshing = (summary as { refreshing?: boolean } | undefined)?.refreshing === true;
  const refreshBusy = isRefreshing || serverRefreshing;
  const [syncNote, setSyncNote] = useState('');

  useEffect(() => {
    if (!refreshBusy) {
      setSyncNote('');
      return;
    }
    const timer = window.setInterval(() => setSyncNote(resubmissionProgress()), 400);
    return () => window.clearInterval(timer);
  }, [refreshBusy]);

  useEffect(() => {
    const onSynced = () => {
      void queryClient.invalidateQueries({ queryKey: getGetDashboardSummaryQueryKey() });
      toast({
        title: 'Sync complete',
        description: 'The dashboard is showing the latest claims.',
      });
    };
    window.addEventListener('crm-dashboard-synced', onSynced);
    return () => window.removeEventListener('crm-dashboard-synced', onSynced);
  }, [queryClient]);

  const handleRefresh = async () => {
    if (refreshBusy) return;
    flushSync(() => {
      setIsRefreshing(true);
      setRefreshError(null);
    });
    await new Promise((resolve) => window.requestAnimationFrame(() => resolve(undefined)));
    let owns = true;
    try {
      const result = await refreshFromZoho();
      if (!result.started) {
        owns = false;
        return;
      }
      if (!result.updated) {
        toast({
          title: 'Zoho export started',
          description: 'The button is ready again. The numbers update when the pull finishes.',
        });
        return;
      }
      await queryClient.invalidateQueries({ queryKey: getGetDashboardSummaryQueryKey() });
      toast({
        title: 'Sync complete',
        description: 'The dashboard is showing the latest claims.',
      });
    } catch (e) {
      setRefreshError(describeError(e));
    } finally {
      if (owns) setIsRefreshing(false);
    }
  };

  const formatCurrency = (amount: number) =>
    new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 }).format(amount);

  // True during manual refresh, initial page load, or server cache warm-up.
  // Hoisted above loading guard so the progress bar shows on reload too.
  const isActivelyRefreshing = refreshBusy || summaryLoading || goalLoading || summary?.cacheReady === false;

  if (summaryLoading || goalLoading) {
    return (
      <div className="max-w-5xl mx-auto">
        <div className="h-1 w-full overflow-hidden bg-transparent">
          <div className="bar-indeterminate h-full w-1/2 bg-blue-500 rounded-full" />
        </div>
        <div className="p-8 space-y-6">
          <div className="flex items-center justify-between">
            <Skeleton className="h-9 w-56" />
            <Skeleton className="h-9 w-36" />
          </div>
          <div className="grid grid-cols-3 gap-4">
            {Array.from({ length: 4 }).map((_, i) => <Skeleton key={i} className="h-24 rounded-xl" />)}
          </div>
          <div className="space-y-3">
            {Array.from({ length: 7 }).map((_, i) => <Skeleton key={i} className="h-14 rounded-xl" />)}
          </div>
        </div>
        <div className="fixed bottom-5 right-5 z-50 flex items-center gap-2 text-xs bg-background border shadow-md rounded-lg px-3.5 py-2.5 text-foreground">
          <RefreshCw className="w-3.5 h-3.5 animate-spin text-blue-500 shrink-0" />
          Loading data from Zoho…
        </div>
      </div>
    );
  }

  if (!summary || !monthlyGoal) {
    return (
      <div className="p-8 flex items-center gap-3 text-muted-foreground">
        <AlertCircle className="w-5 h-5" />
        Failed to load dashboard data
      </div>
    );
  }

  const openClaims = summary.unsent.total + summary.sent.total + summary.acknowledged.total + summary.approved.total + summary.pendingClose.total + summary.declined.total + summary.resubmitted.total;
  const totalOpenAmount = summary.unsent.amount + summary.sent.amount + summary.acknowledged.amount + summary.approved.amount + summary.pendingClose.amount + summary.resubmitted.amount;
  const activeClaims = summary.sent.total + summary.acknowledged.total + summary.approved.total + summary.pendingClose.total;
  const urgentClaims = summary.sent.thirtyDays + summary.acknowledged.thirtyDays + summary.approved.thirtyDays;

  return (
    <div className="max-w-5xl mx-auto">

      {/* Indeterminate progress bar — visible during manual refresh or cache warm-up */}
      <div className="h-1 w-full overflow-hidden bg-transparent">
        {isActivelyRefreshing && (
          <div className="bar-indeterminate h-full w-1/2 bg-blue-500 rounded-full" />
        )}
      </div>

      <div className="px-8 py-7 space-y-4">

      {/* Refreshing toast — floats bottom-right while syncing */}
      {isActivelyRefreshing && (
        <div className="fixed bottom-5 right-5 z-50 flex items-center gap-2 text-xs bg-background border shadow-md rounded-lg px-3.5 py-2.5 text-foreground">
          <RefreshCw className="w-3.5 h-3.5 animate-spin text-blue-500 shrink-0" />
          {syncNote || (refreshBusy ? 'Syncing from Zoho…' : 'Updating data…')}
        </div>
      )}

      {/* Header */}
      <div className="flex items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          {zohoUser && (
            <Avatar className="h-10 w-10 shrink-0">
              <AvatarFallback className="bg-blue-600 text-white font-semibold text-sm">
                {getInitials(zohoUser.fullName)}
              </AvatarFallback>
            </Avatar>
          )}
          <div>
            <h1 className="text-2xl font-bold tracking-tight text-foreground" data-testid="page-title">
              Freight Claims Dashboard
              <span className="ml-2 align-middle text-xs font-medium text-muted-foreground">v{__APP_VERSION__}</span>
            </h1>
            {zohoUser && (
              <p className="text-sm text-muted-foreground leading-tight">
                {zohoUser.fullName}
                {(zohoUser.role || zohoUser.profile) && (
                  <>
                    <span className="mx-1.5 text-muted-foreground/50">·</span>
                    <span className="text-xs">{zohoUser.profile ?? zohoUser.role}</span>
                  </>
                )}
              </p>
            )}
          </div>
        </div>
        <div className="flex flex-col items-end gap-1">
          <Button
            variant="outline"
            size="sm"
            onClick={handleRefresh}
            disabled={refreshBusy}
            data-testid="button-refresh-zoho"
            className="gap-2"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${refreshBusy ? 'animate-spin' : ''}`} />
            {syncNote || (refreshBusy ? 'Syncing from Zoho…' : 'Refresh from Zoho')}
          </Button>
          <p className="text-xs text-muted-foreground" data-testid="last-synced-label">
            {syncNote
              ? syncNote
              : refreshBusy
                ? 'Syncing…'
                : summary.lastSyncedAt
                  ? `Last synced ${formatRelativeTime(summary.lastSyncedAt)}`
                  : 'Not yet synced'}
          </p>
          {(refreshError || summary.error) && (
            <p className="text-xs text-red-500 max-w-sm text-right">{refreshError || summary.error}</p>
          )}
        </div>
      </div>

      {/* KPI tiles */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        <KpiTile label="Total Open Claims" value={openClaims} color="border-l-slate-400" />
        <KpiTile label="Total Open Amount" value={formatUSD(totalOpenAmount)} color="border-l-blue-500" />
      </div>

      {/* Aging legend */}
      <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-xs text-muted-foreground px-1">
        <span className="font-medium text-foreground text-xs uppercase tracking-wide">Aging:</span>
        {(Object.entries(AGING_CONFIG) as [keyof typeof AGING_CONFIG, typeof AGING_CONFIG[keyof typeof AGING_CONFIG]][]).map(([key, cfg]) => (
          <span key={key} className="flex items-center gap-1.5">
            <span className={`w-2 h-2 rounded-full ${cfg.color}`} />
            {cfg.label}
          </span>
        ))}
      </div>

      {/* Stage pipeline */}
      <div className="space-y-3">
        <div className="flex items-center justify-between px-1">
          <h2 className="text-sm font-semibold text-muted-foreground uppercase tracking-wide">Pipeline Stages</h2>
          {isLocked ? (
            <div className="flex items-center gap-1.5 h-8 px-3 rounded-md border bg-muted/50 text-sm text-foreground" data-testid="select-accountable-locked">
              <svg xmlns="http://www.w3.org/2000/svg" className="w-3 h-3 text-muted-foreground shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><rect width="18" height="11" x="3" y="11" rx="2" ry="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/></svg>
              <span>{accountable ?? zohoUser?.fullName}</span>
            </div>
          ) : (
            <Select value={accountable ?? 'all'} onValueChange={(v) => setAccountable(v === 'all' ? undefined : v)}>
              <SelectTrigger className="w-44 h-8 text-sm" data-testid="select-accountable">
                <SelectValue placeholder="All Accountable" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All Accountable</SelectItem>
                {(accountables ?? []).map((name) => (
                  <SelectItem key={name} value={name}>{name}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
        </div>

        <StageAccordion stage="Unsent"        group={summary.unsent}        accountable={accountable} />
        <StageAccordion stage="Sent"          group={summary.sent}          accountable={accountable} />
        <StageAccordion stage="Acknowledged"  group={summary.acknowledged}  accountable={accountable} />
        <StageAccordion stage="Approved"      group={summary.approved}      accountable={accountable} />
        <StageAccordion stage="Pending Close" group={summary.pendingClose}  accountable={accountable} />
        <StageAccordion stage="Declined"      group={summary.declined}      accountable={accountable} />
        <StageAccordion stage="Resubmitted"   group={summary.resubmitted}   accountable={accountable} />
      </div>

      {/* Monthly goal */}
      <div className="rounded-xl border border-border/60 bg-white shadow-sm p-6 space-y-5">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <TrendingUp className="w-4 h-4 text-emerald-500" />
            <h2 className="font-semibold text-sm text-foreground">Monthly Goal — {monthlyGoal.month}</h2>
          </div>
          <span className={`text-xs font-medium px-2 py-0.5 rounded-full ${
            monthlyGoal.percentCount >= 100 ? 'bg-emerald-100 text-emerald-700' :
            monthlyGoal.percentCount >= 75 ? 'bg-blue-100 text-blue-700' :
            'bg-orange-100 text-orange-700'
          }`}>
            {monthlyGoal.percentCount >= 100 ? 'Goal reached 🎉' :
             monthlyGoal.percentCount >= 75 ? 'On track' : 'Below target'}
          </span>
        </div>

        <div className="grid grid-cols-2 gap-6">
          <div className="space-y-2">
            <div className="flex items-baseline justify-between">
              <span className="text-xs text-muted-foreground font-medium">Approvals</span>
              <span className="text-xs font-mono text-muted-foreground">
                {monthlyGoal.actualCount} <span className="text-border">/</span> {monthlyGoal.targetCount}
              </span>
            </div>
            <Progress value={monthlyGoal.percentCount} className="h-2" data-testid="progress-count" />
            <p className="text-xs text-muted-foreground">{monthlyGoal.percentCount.toFixed(1)}% of target</p>
          </div>

          <div className="space-y-2">
            <div className="flex items-baseline justify-between">
              <span className="text-xs text-muted-foreground font-medium">Amount</span>
              <span className="text-xs font-mono text-muted-foreground">
                {formatCurrency(monthlyGoal.actualAmount)} <span className="text-border">/</span> {formatCurrency(monthlyGoal.targetAmount)}
              </span>
            </div>
            <Progress value={monthlyGoal.percentAmount} className="h-2" data-testid="progress-amount" />
            <p className="text-xs text-muted-foreground">{monthlyGoal.percentAmount.toFixed(1)}% of target</p>
          </div>
        </div>
      </div>

      </div>
    </div>
  );
}
