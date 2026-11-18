import { useState } from 'react';
import { useListGoals, useCreateGoal, useUpdateGoal, getListGoalsQueryKey } from '@/api/client';
import type { MonthlyGoal } from '@/api/client';
import { useQueryClient } from '@tanstack/react-query';
import { Plus, Edit, Target } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Form, FormControl, FormField, FormItem, FormLabel, FormMessage } from '@/components/ui/form';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Skeleton } from '@/components/ui/skeleton';
import { useToast } from '@/hooks/use-toast';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';

const goalSchema = z.object({
  month: z.string().regex(/^\d{4}-\d{2}$/, 'Must be YYYY-MM format'),
  targetCount: z.coerce.number().int().nonnegative('Must be non-negative'),
  targetAmount: z.coerce.number().nonnegative('Must be non-negative'),
  notes: z.string().optional(),
});

type GoalFormData = z.infer<typeof goalSchema>;

export default function Goals() {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const { data: goals, isLoading } = useListGoals();

  const [dialogOpen, setDialogOpen] = useState(false);
  const [editingGoal, setEditingGoal] = useState<MonthlyGoal | null>(null);

  const createMutation = useCreateGoal();
  const updateMutation = useUpdateGoal();

  const form = useForm<GoalFormData>({
    resolver: zodResolver(goalSchema),
    defaultValues: {
      month: '',
      targetCount: 0,
      targetAmount: 0,
      notes: '',
    },
  });

  const openDialog = (goal?: MonthlyGoal) => {
    if (goal) {
      setEditingGoal(goal);
      form.reset({
        month: goal.month,
        targetCount: goal.targetCount,
        targetAmount: goal.targetAmount,
        notes: goal.notes || '',
      });
    } else {
      setEditingGoal(null);
      const now = new Date();
      const currentMonth = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
      form.reset({
        month: currentMonth,
        targetCount: 0,
        targetAmount: 0,
        notes: '',
      });
    }
    setDialogOpen(true);
  };

  const closeDialog = () => {
    setDialogOpen(false);
    setEditingGoal(null);
    form.reset();
  };

  const onSubmit = (data: GoalFormData) => {
    if (editingGoal) {
      updateMutation.mutate(
        { id: editingGoal.id, data },
        {
          onSuccess: () => {
            queryClient.invalidateQueries({ queryKey: getListGoalsQueryKey() });
            toast({ title: 'Goal updated', description: 'Monthly goal has been updated.' });
            closeDialog();
          },
          onError: () => {
            toast({ title: 'Error', description: 'Failed to update goal.', variant: 'destructive' });
          },
        }
      );
    } else {
      createMutation.mutate(
        { data },
        {
          onSuccess: () => {
            queryClient.invalidateQueries({ queryKey: getListGoalsQueryKey() });
            toast({ title: 'Goal created', description: 'New monthly goal has been set.' });
            closeDialog();
          },
          onError: () => {
            toast({ title: 'Error', description: 'Failed to create goal.', variant: 'destructive' });
          },
        }
      );
    }
  };

  const formatCurrency = (amount: number) =>
    new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: 0 }).format(amount);

  const formatMonth = (month: string) => {
    const [year, monthNum] = month.split('-');
    const date = new Date(Number(year), Number(monthNum) - 1);
    return date.toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
  };

  return (
    <div className="p-8 space-y-6 max-w-6xl">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-3xl font-bold tracking-tight" data-testid="page-title">Monthly Goals</h1>
          <p className="text-muted-foreground mt-1">Set and track monthly pipeline targets</p>
        </div>
        <Button onClick={() => openDialog()} data-testid="button-add-goal">
          <Plus className="w-4 h-4 mr-2" />
          Set Goal
        </Button>
      </div>

      {isLoading ? (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {Array.from({ length: 3 }).map((_, i) => (
            <Skeleton key={i} className="h-48 w-full" />
          ))}
        </div>
      ) : !goals || goals.length === 0 ? (
        <Card>
          <CardContent className="p-12 text-center text-muted-foreground">
            <Target className="w-12 h-12 mx-auto mb-4 text-muted-foreground/50" />
            <p className="text-lg font-medium">No goals set yet</p>
            <p className="text-sm mt-1">Create your first monthly goal to start tracking progress</p>
          </CardContent>
        </Card>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {goals.map((goal) => (
            <Card key={goal.id} data-testid={`goal-card-${goal.id}`}>
              <CardHeader>
                <div className="flex items-start justify-between">
                  <div>
                    <CardTitle className="text-lg">{formatMonth(goal.month)}</CardTitle>
                    <CardDescription className="mt-1">Monthly targets</CardDescription>
                  </div>
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => openDialog(goal)}
                    data-testid={`button-edit-${goal.id}`}
                  >
                    <Edit className="w-4 h-4" />
                  </Button>
                </div>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="flex items-center justify-between">
                  <span className="text-sm text-muted-foreground">Claims</span>
                  <span className="font-mono font-semibold text-sm">{goal.targetCount}</span>
                </div>
                {goal.notes && (
                  <div className="pt-3 border-t">
                    <p className="text-xs text-muted-foreground">{goal.notes}</p>
                  </div>
                )}
              </CardContent>
            </Card>
          ))}
        </div>
      )}

      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent data-testid="dialog-goal-form">
          <DialogHeader>
            <DialogTitle>{editingGoal ? 'Edit Goal' : 'Set New Goal'}</DialogTitle>
            <DialogDescription>
              {editingGoal ? 'Update the monthly targets' : 'Define targets for a specific month'}
            </DialogDescription>
          </DialogHeader>

          <Form {...form}>
            <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-4">
              <FormField
                control={form.control}
                name="month"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Month *</FormLabel>
                    <FormControl>
                      <Input
                        type="month"
                        {...field}
                        disabled={!!editingGoal}
                        data-testid="input-month"
                      />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />

              <FormField
                control={form.control}
                name="targetCount"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Target Claims *</FormLabel>
                    <FormControl>
                      <Input type="number" min="0" {...field} data-testid="input-targetCount" />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />

              <FormField
                control={form.control}
                name="notes"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Notes</FormLabel>
                    <FormControl>
                      <Textarea {...field} rows={3} data-testid="input-notes" />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />

              <DialogFooter>
                <Button type="button" variant="outline" onClick={closeDialog} data-testid="button-cancel">
                  Cancel
                </Button>
                <Button
                  type="submit"
                  disabled={createMutation.isPending || updateMutation.isPending}
                  data-testid="button-save-goal"
                >
                  {editingGoal ? 'Save Changes' : 'Create Goal'}
                </Button>
              </DialogFooter>
            </form>
          </Form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
