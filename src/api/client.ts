import { useMutation, useQuery, type UseQueryOptions } from "@tanstack/react-query";
import {
  fetchAccountables,
  fetchDashboardSummary,
  fetchDeal,
  fetchDeals,
  fetchMonthlyGoal,
} from "@/lib/claims-store";
import { createGoal, listGoals, updateGoal } from "@/lib/goals-store";
import type { Deal, ListDealsParams, MonthlyGoal, MonthlyGoalProgress, DashboardSummary } from "@/lib/claims-logic";

type QueryOptions<T> = {
  query?: Omit<UseQueryOptions<T, Error, T, readonly unknown[]>, "queryKey" | "queryFn">;
};

export type { Deal, ListDealsParams, MonthlyGoal, MonthlyGoalProgress, DashboardSummary };

export const getGetDashboardSummaryQueryKey = (params?: { accountable?: string }) =>
  ["/dashboard/summary", ...(params ? [params] : [])] as const;

export const getGetDashboardMonthlyGoalQueryKey = () => ["/dashboard/monthly-goal"] as const;

export const getGetDashboardAccountablesQueryKey = () => ["/dashboard/accountables"] as const;

export const getListDealsQueryKey = (params?: ListDealsParams) =>
  ["/deals", ...(params ? [params] : [])] as const;

export const getGetDealQueryKey = (id: string) => ["/deals", id] as const;

export const getListGoalsQueryKey = () => ["/goals"] as const;

export function useGetDashboardSummary(
  params?: { accountable?: string },
  options?: QueryOptions<DashboardSummary>,
) {
  return useQuery({
    queryKey: getGetDashboardSummaryQueryKey(params),
    queryFn: () => fetchDashboardSummary(params?.accountable),
    ...options?.query,
    staleTime: 0,
  });
}

export function useGetDashboardMonthlyGoal(options?: QueryOptions<MonthlyGoalProgress>) {
  return useQuery({
    queryKey: getGetDashboardMonthlyGoalQueryKey(),
    queryFn: fetchMonthlyGoal,
    ...options?.query,
    staleTime: 0,
  });
}

export function useGetDashboardAccountables() {
  return useQuery({
    queryKey: getGetDashboardAccountablesQueryKey(),
    queryFn: fetchAccountables,
  });
}

export function useListDeals(params: ListDealsParams, options?: QueryOptions<Deal[]>) {
  return useQuery({
    queryKey: getListDealsQueryKey(params),
    queryFn: () => fetchDeals(params),
    ...options?.query,
  });
}

export function useGetDeal(id: string) {
  return useQuery({
    queryKey: getGetDealQueryKey(id),
    queryFn: () => fetchDeal(id),
    enabled: Boolean(id),
  });
}

export function useListGoals() {
  return useQuery({
    queryKey: getListGoalsQueryKey(),
    queryFn: async () => listGoals(),
  });
}

export function useCreateGoal() {
  return useMutation({
    mutationFn: async (variables: { data: { month: string; targetCount: number; targetAmount: number; notes?: string } }) =>
      createGoal(variables.data),
  });
}

export function useUpdateGoal() {
  return useMutation({
    mutationFn: async (variables: {
      id: number;
      data: { month?: string; targetCount?: number; targetAmount?: number; notes?: string };
    }) => updateGoal(variables.id, variables.data),
  });
}
