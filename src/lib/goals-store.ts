import type { MonthlyGoal } from "@/lib/claims-logic";

const STORAGE_KEY = "crm-dashboard-goals";

function readGoals(): MonthlyGoal[] {
  try {
    const parsed = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "[]") as MonthlyGoal[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writeGoals(goals: MonthlyGoal[]): void {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(goals));
}

export function listGoals(): MonthlyGoal[] {
  return readGoals().sort((a, b) => a.month.localeCompare(b.month));
}

export function goalForMonth(month: string): MonthlyGoal | null {
  return readGoals().find((goal) => goal.month === month) ?? null;
}

export function createGoal(input: {
  month: string;
  targetCount: number;
  targetAmount: number;
  notes?: string;
}): MonthlyGoal {
  const goals = readGoals();
  if (goals.some((goal) => goal.month === input.month)) {
    throw new Error(`A goal for ${input.month} already exists`);
  }
  const goal: MonthlyGoal = {
    id: goals.reduce((max, item) => Math.max(max, item.id), 0) + 1,
    month: input.month,
    targetCount: input.targetCount,
    targetAmount: input.targetAmount,
    notes: input.notes?.trim() ? input.notes : null,
    createdAt: new Date().toISOString(),
  };
  goals.push(goal);
  writeGoals(goals);
  return goal;
}

export function updateGoal(
  id: number,
  input: { targetCount?: number; targetAmount?: number; notes?: string },
): MonthlyGoal {
  const goals = readGoals();
  const goal = goals.find((item) => item.id === id);
  if (!goal) throw new Error("Goal not found");
  if (input.targetCount !== undefined) goal.targetCount = input.targetCount;
  if (input.targetAmount !== undefined) goal.targetAmount = input.targetAmount;
  if (input.notes !== undefined) goal.notes = input.notes.trim() ? input.notes : null;
  writeGoals(goals);
  return goal;
}
