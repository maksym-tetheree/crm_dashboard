import { useParams } from 'wouter';
import { useEffect, useState } from 'react';
import { useGetDeal } from '@/api/client';
import { countClaimResubmissions } from '@/lib/claims-store';
import { describeError } from '@/lib/zoho-response';
import { ArrowLeft } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { Badge } from '@/components/ui/badge';
import { Link } from 'wouter';

const getClaimStageBadgeVariant = (stage: string | null) => {
  if (!stage) return 'secondary';
  switch (stage) {
    case 'Approved':
      return 'default';
    case 'Pending Close':
      return 'default';
    case 'Declined':
      return 'destructive';
    case 'Sent':
    case 'Acknowledged':
      return 'secondary';
    case 'Unsent':
      return 'outline';
    case 'Resubmitted':
      return 'secondary';
    default:
      return 'secondary';
  }
};

export default function ContactDetail() {
  const params = useParams();
  const dealId = params.id as string;

  const { data: deal, isLoading, error } = useGetDeal(dealId);
  const [resubmittedStages, setResubmittedStages] = useState<number | null>(null);
  const [resubmittedError, setResubmittedError] = useState<string | null>(null);

  useEffect(() => {
    if (!deal || deal.claimStage !== 'Resubmitted') {
      setResubmittedStages(null);
      setResubmittedError(null);
      return;
    }
    let cancelled = false;
    setResubmittedStages(null);
    setResubmittedError(null);
    countClaimResubmissions(deal.id)
      .then((count) => {
        if (!cancelled) setResubmittedStages(count);
      })
      .catch((loadError: unknown) => {
        if (!cancelled) setResubmittedError(describeError(loadError));
      });
    return () => {
      cancelled = true;
    };
  }, [deal?.id, deal?.claimStage]);

  const formatCurrency = (amount: number | null | undefined) =>
    amount ? new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: 2 }).format(amount) : '—';

  const formatDate = (date: string | null | undefined) =>
    date ? new Date(date).toLocaleString('en-US', { 
      month: 'short', 
      day: 'numeric', 
      year: 'numeric',
      hour: 'numeric',
      minute: '2-digit'
    }) : '—';

  if (isLoading) {
    return (
      <div className="p-8 space-y-6">
        <Skeleton className="h-10 w-64" />
        <Card>
          <CardHeader>
            <Skeleton className="h-6 w-48" />
          </CardHeader>
          <CardContent className="space-y-4">
            {Array.from({ length: 8 }).map((_, i) => (
              <Skeleton key={i} className="h-10 w-full" />
            ))}
          </CardContent>
        </Card>
      </div>
    );
  }

  if (error || !deal) {
    return (
      <div className="p-8 space-y-6">
        <div className="flex items-center gap-4">
          <Button variant="ghost" size="sm" asChild data-testid="button-back">
            <Link href="/deals">
              <ArrowLeft className="w-4 h-4 mr-2" />
              Back to Claims
            </Link>
          </Button>
        </div>
        <Card>
          <CardContent className="p-12 text-center text-muted-foreground">
            <p className="text-lg font-medium">Deal not found</p>
            <p className="text-sm mt-1">The deal you're looking for doesn't exist or has been removed from Zoho CRM.</p>
          </CardContent>
        </Card>
      </div>
    );
  }

  return (
    <div className="p-8 space-y-6 max-w-4xl">
      <div className="flex items-center gap-4">
        <Button variant="ghost" size="sm" asChild data-testid="button-back">
          <Link href="/deals">
            <ArrowLeft className="w-4 h-4 mr-2" />
            Back to Deals
          </Link>
        </Button>
      </div>

      <div>
        <h1 className="text-3xl font-bold tracking-tight" data-testid="page-title">
          {deal.dealName ?? 'Claim'}
        </h1>
        <p className="text-muted-foreground mt-1">
          Deal details from Zoho CRM
        </p>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Deal Information</CardTitle>
          <CardDescription>
            Read-only data synced from Zoho CRM
          </CardDescription>
        </CardHeader>
        <CardContent>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            <div className="space-y-1">
              <p className="text-sm font-medium text-muted-foreground">Claim Stage</p>
              <Badge variant={getClaimStageBadgeVariant(deal.claimStage)} data-testid="badge-claim-stage">
                {deal.claimStage || 'Not Set'}
              </Badge>
            </div>

            <div className="space-y-1">
              <p className="text-sm font-medium text-muted-foreground">Amount</p>
              <p className="text-base font-mono" data-testid="text-amount">
                {formatCurrency(deal.amount)}
              </p>
            </div>

            <div className="space-y-1">
              <p className="text-sm font-medium text-muted-foreground">Account Name</p>
              <p className="text-base" data-testid="text-account-name">
                {deal.accountName || '—'}
              </p>
            </div>

            <div className="space-y-1">
              <p className="text-sm font-medium text-muted-foreground">Owner</p>
              <p className="text-base" data-testid="text-owner">
                {deal.ownerName || '—'}
              </p>
            </div>

            <div className="space-y-1">
              <p className="text-sm font-medium text-muted-foreground">Email</p>
              <p className="text-base" data-testid="text-email">
                {deal.email || '—'}
              </p>
            </div>

            <div className="space-y-1">
              <p className="text-sm font-medium text-muted-foreground">Phone</p>
              <p className="text-base" data-testid="text-phone">
                {deal.phone || '—'}
              </p>
            </div>

            <div className="space-y-1">
              <p className="text-sm font-medium text-muted-foreground">Modified Date</p>
              <p className="text-base" data-testid="text-modified-time">
                {formatDate(deal.modifiedTime)}
              </p>
            </div>

            <div className="space-y-1">
              <p className="text-sm font-medium text-muted-foreground">Created Date</p>
              <p className="text-base" data-testid="text-created-time">
                {formatDate(deal.createdTime)}
              </p>
            </div>

            <div className="space-y-1">
              <p className="text-sm font-medium text-muted-foreground">Aging Days</p>
              <p className="text-base font-mono" data-testid="text-aging-days">
                {deal.agingDays !== null && deal.agingDays !== undefined ? `${deal.agingDays} days` : '—'}
              </p>
            </div>

            <div className="space-y-1">
              <p className="text-sm font-medium text-muted-foreground">Resubmitted stages</p>
              <p className="text-base font-mono" data-testid="text-resubmissions">
                {deal.claimStage !== 'Resubmitted'
                  ? '—'
                  : resubmittedError
                    ? resubmittedError
                    : resubmittedStages === null
                      ? 'Counting…'
                      : resubmittedStages}
              </p>
            </div>

            <div className="space-y-1">
              <p className="text-sm font-medium text-muted-foreground">Deal ID (Zoho)</p>
              <p className="text-base font-mono text-xs" data-testid="text-deal-id">
                {deal.id}
              </p>
            </div>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
