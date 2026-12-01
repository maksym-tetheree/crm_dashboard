import { useState, useMemo, useEffect } from 'react';
import { useLocation, useSearch } from 'wouter';
import { useListDeals, getListDealsQueryKey, getGetDashboardSummaryQueryKey, useGetDashboardAccountables, useGetDashboardSummary } from '@/api/client';
import type { ListDealsParams } from '@/api/client';
import { refreshFromZoho } from '@/lib/claims-store';
import { dealCanvasUrl } from '@/lib/zoho-connection';
import { useQueryClient } from '@tanstack/react-query';
import { flushSync } from 'react-dom';
import { Search, Eye, RefreshCw, ArrowLeft, FileSpreadsheet } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { AgingBadge } from '@/components/aging-badge';
import { StatusBadge } from '@/components/status-badge';
import { useToast } from '@/hooks/use-toast';
import { Link } from 'wouter';
import { exportClaimsToExcel } from '@/lib/export-xlsx';
import { filterDeals } from '@/lib/claims-logic';

const ALL_CLAIMS: ListDealsParams = {};

export default function Contacts() {
  const [, setLocation] = useLocation();
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const [isRefreshing, setIsRefreshing] = useState(false);

  // Parse URL params for initial filters (hash router stores query in the hash fragment)
  const locationSearch = useSearch();
  const urlParams = useMemo(() => {
    const params = new URLSearchParams(locationSearch);
    return {
      claimStage: params.get('claimStage') || undefined,
      aging: params.get('aging') || undefined,
      resubmissions: params.get('resubmissions') || undefined,
      amount: params.get('amount') || undefined,
      accountable: params.get('accountable') || undefined,
    };
  }, [locationSearch]);

  const [search, setSearch] = useState('');
  const [claimStageFilter, setClaimStageFilter] = useState<string | undefined>(urlParams.claimStage);
  const [agingFilter, setAgingFilter] = useState<string | undefined>(urlParams.aging);
  const [resubmissionsFilter, setResubmissionsFilter] = useState<string | undefined>(urlParams.resubmissions);
  const [amountFilter, setAmountFilter] = useState<string | undefined>(urlParams.amount);
  const [accountableFilter, setAccountableFilter] = useState<string | undefined>(urlParams.accountable);

  const { data: accountables } = useGetDashboardAccountables();
  const { data: summary } = useGetDashboardSummary(undefined, {
    query: {
      refetchInterval: (query) => {
        const data = query.state.data as { cacheReady?: boolean } | undefined;
        return data?.cacheReady === false ? 2_000 : 5 * 60_000;
      },
    }
  });
  // Do not query the full claims cache until the summary confirms the atomic
  // Zoho refresh has completed on a cold start. During later refreshes, the
  // API preserves its last complete result set, which is safe to display.
  const cacheReady = summary?.cacheReady === true;
  const hasCachedDeals = (summary?.totalDeals ?? 0) > 0;
  const canLoadDeals = cacheReady || hasCachedDeals;

  const effectiveAccountable = (accountableFilter && accountableFilter !== 'all') ? accountableFilter : undefined;
  const effectiveStage = (claimStageFilter && claimStageFilter !== 'all') ? claimStageFilter : undefined;
  const effectiveAging = (agingFilter && agingFilter !== 'all') ? agingFilter : undefined;
  const effectiveResubmissions = (resubmissionsFilter && resubmissionsFilter !== 'all') ? resubmissionsFilter : undefined;
  const effectiveAmount = (amountFilter && amountFilter !== 'all') ? amountFilter : undefined;

  const hasFilters = !!(search || effectiveAccountable || effectiveStage || effectiveAging || effectiveResubmissions || effectiveAmount);

  const { data: loadedDeals, isLoading } = useListDeals(ALL_CLAIMS, {
    query: {
      staleTime: Infinity,
      enabled: canLoadDeals,
    },
  });

  const deals = useMemo(() => {
    if (!loadedDeals) return loadedDeals;
    return filterDeals(loadedDeals, {
      search: search || undefined,
      claimStage: effectiveStage as ListDealsParams['claimStage'],
      aging: effectiveAging as ListDealsParams['aging'],
      resubmissions: effectiveResubmissions,
      amountBand: effectiveAmount,
      accountable: effectiveAccountable,
    });
  }, [loadedDeals, search, effectiveStage, effectiveAging, effectiveResubmissions, effectiveAmount, effectiveAccountable]);

  useEffect(() => {
    const onSynced = () => {
      void queryClient.invalidateQueries({ queryKey: getGetDashboardSummaryQueryKey() });
      void queryClient.invalidateQueries({ queryKey: getListDealsQueryKey(ALL_CLAIMS) });
      toast({ title: 'Sync complete', description: 'The claims list is showing the latest claims.' });
    };
    window.addEventListener('crm-dashboard-synced', onSynced);
    return () => window.removeEventListener('crm-dashboard-synced', onSynced);
  }, [queryClient]);

  const handleRefresh = async () => {
    if (isRefreshing) return;
    flushSync(() => setIsRefreshing(true));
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
          title: 'Refresh failed',
          description: 'The sync did not finish, so the last synced time was left unchanged.',
          variant: 'destructive',
        });
        return;
      }
      await queryClient.invalidateQueries({ queryKey: getGetDashboardSummaryQueryKey() });
      await queryClient.invalidateQueries({ queryKey: getListDealsQueryKey(ALL_CLAIMS) });
      toast({ title: 'Sync complete', description: 'The claims list is showing the latest claims.' });
    } catch (error) {
      toast({
        title: 'Refresh failed',
        description: error instanceof Error ? error.message : 'Could not start the Zoho sync.',
        variant: 'destructive',
      });
    } finally {
      if (owns) setIsRefreshing(false);
    }
  };

  const handleExport = () => {
    if (!deals?.length) return;
    exportClaimsToExcel(deals);
    toast({
      title: 'Export downloaded',
      description: `${deals.length} filtered claim${deals.length === 1 ? '' : 's'} exported to Excel.`,
    });
  };

  const formatCurrency = (amount: number | null | undefined) =>
    amount ? new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: 0 }).format(amount) : '—';

  const formatDate = (date: string | null | undefined) =>
    date ? new Date(date).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : '—';

  return (
    <div className="p-8 space-y-6">
      <Button
        variant="ghost"
        size="sm"
        onClick={() => setLocation('/')}
        className="gap-1.5 -ml-2 text-muted-foreground hover:text-foreground"
      >
        <ArrowLeft className="w-4 h-4" />
        Back to Dashboard
      </Button>

      {!cacheReady && (
        <div className="flex items-center gap-2 text-xs text-muted-foreground bg-muted/50 border rounded-lg px-3 py-2">
          <RefreshCw className="w-3 h-3 animate-spin shrink-0" />
           Syncing data from Zoho — showing the last complete results…
        </div>
      )}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-3xl font-bold tracking-tight" data-testid="page-title">Claims</h1>
          <p className="text-muted-foreground mt-1">View and filter claims from Zoho CRM</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button
            variant="outline"
            onClick={handleExport}
            disabled={!deals?.length || isLoading || !canLoadDeals}
            data-testid="button-export-excel"
          >
            <FileSpreadsheet className="w-4 h-4" />
            Export to Excel
          </Button>
          <Button
            variant="outline"
            onClick={handleRefresh}
            disabled={isRefreshing}
            data-testid="button-refresh-deals"
          >
            <RefreshCw className={`w-4 h-4 ${isRefreshing ? 'animate-spin' : ''}`} />
            {isRefreshing ? 'Syncing from Zoho…' : 'Refresh from Zoho'}
          </Button>
        </div>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Filters</CardTitle>
          <CardDescription>Search and filter your claims</CardDescription>
        </CardHeader>
        <CardContent>
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-6 gap-4">
            <div className="relative">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
              <Input
                placeholder="Search by claim number, account..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="pl-9"
                data-testid="input-search"
              />
            </div>

            <Select value={accountableFilter} onValueChange={setAccountableFilter}>
              <SelectTrigger data-testid="select-accountable">
                <SelectValue placeholder="All Accountable" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All Accountable</SelectItem>
                {(accountables ?? []).map((name) => (
                  <SelectItem key={name} value={name}>{name}</SelectItem>
                ))}
              </SelectContent>
            </Select>

            <Select value={claimStageFilter} onValueChange={setClaimStageFilter}>
              <SelectTrigger data-testid="select-claim-stage">
                <SelectValue placeholder="All Claim Stages" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All Claim Stages</SelectItem>
                <SelectItem value="Unsent">Unsent</SelectItem>
                <SelectItem value="Sent">Sent</SelectItem>
                <SelectItem value="Acknowledged">Acknowledged</SelectItem>
                <SelectItem value="Approved">Approved</SelectItem>
                <SelectItem value="Pending Close">Pending Close</SelectItem>
                <SelectItem value="Declined">Declined</SelectItem>
                <SelectItem value="Resubmitted">Resubmitted</SelectItem>
              </SelectContent>
            </Select>

            <Select value={agingFilter} onValueChange={setAgingFilter}>
              <SelectTrigger data-testid="select-aging">
                <SelectValue placeholder="All Aging" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All Aging</SelectItem>
                <SelectItem value="new">New (1-5 days)</SelectItem>
                <SelectItem value="five_days">5 Days (6-15)</SelectItem>
                <SelectItem value="fifteen_days">15 Days (16-30)</SelectItem>
                <SelectItem value="thirty_days">30+ Days</SelectItem>
              </SelectContent>
            </Select>

            <Select value={amountFilter} onValueChange={setAmountFilter}>
              <SelectTrigger data-testid="select-amount">
                <SelectValue placeholder="All amounts" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All amounts</SelectItem>
                <SelectItem value="under10k">Claims under $10K</SelectItem>
                <SelectItem value="over10k">Claims over $10K</SelectItem>
              </SelectContent>
            </Select>

            <Select value={resubmissionsFilter} onValueChange={setResubmissionsFilter}>
              <SelectTrigger data-testid="select-resubmissions">
                <SelectValue placeholder="All resubmissions" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All resubmissions</SelectItem>
                <SelectItem value="once">Resubmitted once</SelectItem>
                <SelectItem value="twice">Resubmitted twice</SelectItem>
                <SelectItem value="three_or_more">Resubmitted three times and more</SelectItem>
              </SelectContent>
            </Select>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Claim List</CardTitle>
          <CardDescription>
            {!hasFilters ? 'Apply a filter to load claims' : deals ? `${deals.length} claim${deals.length !== 1 ? 's' : ''} found` : 'Loading...'}
          </CardDescription>
        </CardHeader>
        <CardContent className="p-0">
          {!hasFilters ? (
            <div className="p-12 text-center text-muted-foreground">
              <p className="text-lg font-medium">No filters applied</p>
              <p className="text-sm mt-1">Select an accountable, stage, or aging filter to load claims</p>
            </div>
           ) : isLoading || !canLoadDeals ? (
            <div className="p-6 space-y-3">
              {Array.from({ length: 5 }).map((_, i) => (
                <Skeleton key={i} className="h-12 w-full" />
              ))}
            </div>
          ) : !deals || deals.length === 0 ? (
            <div className="p-12 text-center text-muted-foreground">
              <p className="text-lg font-medium">No claims found</p>
              <p className="text-sm mt-1">Try adjusting your filters or refresh from Zoho</p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <Table className="text-xs">
                <TableHeader>
                  <TableRow>
                    <TableHead>Claim Number</TableHead>
                    <TableHead>Parent Client</TableHead>
                    <TableHead>Carrier</TableHead>
                    <TableHead>Accountable</TableHead>
                    <TableHead>Claim Stage</TableHead>
                    <TableHead>Aging</TableHead>
                    <TableHead>{effectiveStage === 'Unsent' ? 'Claim Date' : 'Last Follow Up'}</TableHead>
                    <TableHead className="text-right">Amount</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {deals.map((deal) => (
                    <TableRow key={deal.id} data-testid={`deal-row-${deal.id}`}>
                      <TableCell className="font-medium">
                        <a
                          href={dealCanvasUrl(deal.id)}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="text-blue-600 hover:underline"
                        >
                          {deal.dealName}
                        </a>
                      </TableCell>
                      <TableCell>{deal.parentClientName || '—'}</TableCell>
                      <TableCell>{deal.carrierName || '—'}</TableCell>
                      <TableCell>{deal.accountName || '—'}</TableCell>
                      <TableCell>
                        <StatusBadge status={deal.claimStage} />
                      </TableCell>
                      <TableCell>
                        <AgingBadge bucket={deal.agingBucket} />
                      </TableCell>
                      <TableCell className="text-sm text-muted-foreground">
                        <span className="whitespace-nowrap">{formatDate(effectiveStage === 'Unsent' ? (deal.claimDate ?? deal.createdTime) : deal.followUpDate)}</span>
                      </TableCell>
                      <TableCell className="text-right font-mono text-sm">
                        {formatCurrency(deal.claimTotalOpenAmountInUsd)}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
