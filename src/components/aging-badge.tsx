import { Badge } from '@/components/ui/badge';

type AgingBucket = 'new' | 'five_days' | 'fifteen_days' | 'thirty_days';

const agingConfig: Record<AgingBucket, { label: string; color: string; dotColor: string }> = {
  new: { label: 'New', color: 'bg-green-100 text-green-800 border-green-200', dotColor: 'bg-green-500' },
  five_days: { label: '5 Days', color: 'bg-yellow-100 text-yellow-800 border-yellow-200', dotColor: 'bg-yellow-500' },
  fifteen_days: { label: '15 Days', color: 'bg-orange-100 text-orange-800 border-orange-200', dotColor: 'bg-orange-500' },
  thirty_days: { label: '30+ Days', color: 'bg-red-100 text-red-800 border-red-200', dotColor: 'bg-red-500' },
};

interface AgingBadgeProps {
  bucket: AgingBucket | null | undefined;
  variant?: 'default' | 'dot-only';
}

export function AgingBadge({ bucket, variant = 'default' }: AgingBadgeProps) {
  if (!bucket) return null;
  
  const config = agingConfig[bucket];
  
  if (variant === 'dot-only') {
    return <div className={`w-2 h-2 rounded-full ${config.dotColor}`} data-testid={`aging-dot-${bucket}`} />;
  }
  
  return (
    <Badge variant="outline" className={`${config.color} text-xs font-medium border`} data-testid={`aging-badge-${bucket}`}>
      <div className={`w-1.5 h-1.5 rounded-full ${config.dotColor} mr-1.5`} />
      {config.label}
    </Badge>
  );
}
