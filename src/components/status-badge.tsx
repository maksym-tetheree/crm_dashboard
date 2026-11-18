import { Badge } from '@/components/ui/badge';

const claimStageConfig: Record<string, { label: string; color: string }> = {
  'Unsent': { label: 'Unsent', color: 'bg-slate-100 text-slate-700 border-slate-200' },
  'Sent': { label: 'Sent', color: 'bg-blue-100 text-blue-700 border-blue-200' },
  'Acknowledged': { label: 'Acknowledged', color: 'bg-cyan-100 text-cyan-700 border-cyan-200' },
  'Approved': { label: 'Approved', color: 'bg-green-100 text-green-700 border-green-200' },
  'Pending Close': { label: 'Pending Close', color: 'bg-teal-100 text-teal-700 border-teal-200' },
  'Declined': { label: 'Declined', color: 'bg-red-100 text-red-700 border-red-200' },
  'Resubmitted': { label: 'Resubmitted', color: 'bg-amber-100 text-amber-700 border-amber-200' },
};

interface StatusBadgeProps {
  status: string | null;
}

export function StatusBadge({ status }: StatusBadgeProps) {
  if (!status) {
    return (
      <Badge variant="outline" className="bg-slate-50 text-slate-400 border-slate-200 text-xs font-medium border">
        Not Set
      </Badge>
    );
  }

  const config = claimStageConfig[status];
  
  if (!config) {
    return (
      <Badge variant="outline" className="bg-slate-100 text-slate-700 border-slate-200 text-xs font-medium border">
        {status}
      </Badge>
    );
  }
  
  return (
    <Badge variant="outline" className={`${config.color} text-xs font-medium border`} data-testid={`status-badge-${status}`}>
      {config.label}
    </Badge>
  );
}
