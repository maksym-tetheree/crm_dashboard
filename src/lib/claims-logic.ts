export interface ZohoDeal {
  id: string;
  Deal_Name: string;
  Stage: string | null;
  Claim_Stage: string | null;
  claim_date: string | null;
  Amount: number | null;
  claim_total_open_amount_in_usd: number | null;
  claim_status_definition: string | null;
  Account_Name: { name: string } | string | null;
  Parent_Client: { id: string } | null;
  Carrier?: { id: string } | null;
  Modified_Time: string | null;
  Follow_Up_Date: string | null;
  Created_Time: string | null;
  Owner: { name: string } | null;
  Email?: string | null;
  Phone?: string | null;
  No_of_Resubmissions?: number | null;
  [key: string]: unknown;
}

export type AgingBucket = "new" | "five_days" | "fifteen_days" | "thirty_days";

export interface AmountSplit {
  underCount: number;
  underAmount: number;
  overCount: number;
  overAmount: number;
}

export interface AgingGroup {
  new: number;
  newAmount: number;
  fiveDays: number;
  fiveDaysAmount: number;
  fifteenDays: number;
  fifteenDaysAmount: number;
  thirtyDays: number;
  thirtyDaysAmount: number;
  total: number;
  amount: number;
  under10kCount: number;
  under10kAmount: number;
  over10kCount: number;
  over10kAmount: number;
  newSplit: AmountSplit;
  fiveDaysSplit: AmountSplit;
  fifteenDaysSplit: AmountSplit;
  thirtyDaysSplit: AmountSplit;
  resubmittedOnce: number;
  resubmittedOnceAmount: number;
  resubmittedOnceSplit: AmountSplit;
  resubmittedTwice: number;
  resubmittedTwiceAmount: number;
  resubmittedTwiceSplit: AmountSplit;
  resubmittedThreeOrMore: number;
  resubmittedThreeOrMoreAmount: number;
  resubmittedThreeOrMoreSplit: AmountSplit;
}

export interface DashboardSummary {
  unsent: AgingGroup;
  sent: AgingGroup;
  acknowledged: AgingGroup;
  approved: AgingGroup;
  pendingClose: AgingGroup;
  declined: AgingGroup;
  resubmitted: AgingGroup;
  totalDeals: number;
  totalAmount: number;
  lastSyncedAt: string | null;
  cacheReady: boolean;
  refreshing: boolean;
  error: string | null;
}

export interface Deal {
  id: string;
  dealName: string;
  claimStage: string | null;
  amount: number | null;
  claimTotalOpenAmountInUsd: number | null;
  accountName: string | null;
  parentClientName: string | null;
  carrierName: string | null;
  email: string | null;
  phone: string | null;
  modifiedTime: string | null;
  followUpDate: string | null;
  createdTime: string | null;
  claimDate: string | null;
  ownerName: string | null;
  noOfResubmissions: number | null;
  agingDays: number | null;
  agingBucket: AgingBucket | null;
}

export type ResubmissionBucket = "once" | "twice" | "three_or_more";

export interface ListDealsParams {
  search?: string;
  claimStage?: string;
  aging?: string;
  amountBand?: string;
  resubmissions?: string;
  accountable?: string;
}

export interface MonthlyGoal {
  id: number;
  month: string;
  targetCount: number;
  targetAmount: number;
  notes: string | null;
  createdAt: string;
}

export interface MonthlyGoalProgress {
  month: string;
  targetCount: number;
  targetAmount: number;
  actualCount: number;
  actualAmount: number;
  percentCount: number;
  percentAmount: number;
  goal: MonthlyGoal | null;
}

export function getClaimStage(deal: ZohoDeal): string | null {
  return deal.Claim_Stage ?? deal.Stage ?? null;
}

function historyStageName(value: unknown): string {
  if (typeof value === "string") return value.trim();
  if (value && typeof value === "object" && "name" in value) {
    const name = (value as { name?: unknown }).name;
    return typeof name === "string" ? name.trim() : "";
  }
  return "";
}

export function countResubmittedHistory(rows: unknown[]): number {
  let count = 0;
  for (const row of rows) {
    if (!row || typeof row !== "object") continue;
    const record = row as Record<string, unknown>;
    const stages = [record.Claim_Stage, record.Stage, record.Moved_To].map(historyStageName);
    if (stages.some((stage) => stage.toLowerCase() === "resubmitted")) count++;
  }
  return count;
}

export interface HistoryQuery {
  module: string;
  stageField: string;
  parentField: string;
}

function recordOf(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

function isClaimStageHistory(row: Record<string, unknown>): boolean {
  const api = typeof row.api_name === "string" ? row.api_name : "";
  const label = typeof row.display_label === "string" ? row.display_label : typeof row.name === "string" ? row.name : "";
  return /claim[_\s-]*stage[_\s-]*history/i.test(api) || /claim\s*stage\s*history/i.test(label);
}

function lookupModuleName(field: Record<string, unknown>): string {
  const lookup = recordOf(field.lookup);
  const module = recordOf(lookup?.module);
  if (typeof module?.api_name === "string") return module.api_name;
  if (typeof lookup?.module === "string") return lookup.module;
  return "";
}

function picklistIncludesResubmitted(field: Record<string, unknown>): boolean {
  if (!Array.isArray(field.pick_list_values)) return false;
  return field.pick_list_values.some((value) => {
    const entry = recordOf(value);
    const text = historyStageName(entry?.display_value ?? entry?.actual_value ?? value);
    return text.toLowerCase() === "resubmitted";
  });
}

export function claimStageHistoryModule(relatedLists: unknown[]): string {
  const list = relatedLists.map(recordOf).find((row) => row && isClaimStageHistory(row));
  if (!list) throw new Error("Claim Stage History is not a related list on Deals");
  const moduleRecord = recordOf(list.module);
  const moduleName = typeof moduleRecord?.api_name === "string" ? moduleRecord.api_name : typeof list.api_name === "string" ? list.api_name : "";
  if (!moduleName) throw new Error("Claim Stage History has no module name");
  return moduleName;
}

export function discoverHistoryQuery(relatedLists: unknown[], fields: unknown[]): HistoryQuery {
  const moduleName = claimStageHistoryModule(relatedLists);

  const fieldRecords = fields.map(recordOf).filter((field): field is Record<string, unknown> => field !== null);
  const dealLookups = fieldRecords.filter((field) => {
    if (field.data_type !== "lookup" || typeof field.api_name !== "string") return false;
    const module = lookupModuleName(field);
    return module === "Deals" || module === "Potentials";
  });
  const parent = dealLookups.find((field) => /^(Claim|Deal|Parent_Id|Related_To)$/i.test(String(field.api_name))) ?? dealLookups[0];
  const stage =
    fieldRecords.find((field) => field.api_name === "Claim_Stage") ??
    fieldRecords.find((field) => picklistIncludesResubmitted(field)) ??
    fieldRecords.find((field) => field.data_type === "picklist" && /stage/i.test(String(field.api_name)));
  if (typeof parent?.api_name !== "string" || typeof stage?.api_name !== "string") {
    throw new Error("Claim Stage History is missing the deal or stage field");
  }
  return { module: moduleName, stageField: stage.api_name, parentField: parent.api_name };
}

export const HISTORY_PAGE_SIZE = 200;

export function resubmittedHistoryQuery(afterId?: string | null, claimId?: string | null): string {
  const filters = ["Claim_Stage = 'Resubmitted'", "Claim_Number.Claim_Stage = 'Resubmitted'"];
  if (claimId) filters.push(`Claim_Number = '${claimId}'`);
  if (afterId) filters.push(`id > '${afterId}'`);
  const where = filters.reduce((left, right) => `(${left} AND ${right})`);
  return `SELECT id, Claim_Number FROM Claim_Stage_History WHERE ${where} ORDER BY id ASC LIMIT ${HISTORY_PAGE_SIZE}`;
}

export function historyCursor(rows: Array<{ id?: string }>): string | null {
  if (rows.length < HISTORY_PAGE_SIZE) return null;
  const id = rows[rows.length - 1]?.id;
  if (!id) throw new Error("Claim Stage History returned an invalid pagination cursor");
  return id;
}

export function tallyClaimNumberHistory(rows: unknown[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const row of rows) {
    const record = recordOf(row);
    const dealId = record ? lookupId(record.Claim_Number) : null;
    if (!dealId) continue;
    counts.set(dealId, (counts.get(dealId) ?? 0) + 1);
  }
  return counts;
}

export function historyDealId(row: unknown): string | null {
  const record = recordOf(row);
  if (!record) return null;
  const preferred = ["Claim_Number", "Claim", "Deal", "Parent_Id", "Related_To", "Deal_Name", "Claim_Name", "Potential_Name", "What_Id"];
  for (const key of preferred) {
    const id = lookupId(record[key]);
    if (id) return id;
  }
  for (const [key, value] of Object.entries(record)) {
    if (key === "id" || key.startsWith("$") || key === "Owner" || key === "Created_By" || key === "Modified_By") continue;
    const id = lookupId(value);
    if (id) return id;
  }
  return null;
}

function lookupId(value: unknown): string | null {
  if (typeof value === "string" && /^\d{12,}$/.test(value.trim())) return value.trim();
  const record = recordOf(value);
  return record && typeof record.id === "string" && record.id ? record.id : null;
}

export function tallyResubmittedHistory(rows: unknown[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const row of rows) {
    if (countResubmittedHistory([row]) === 0) continue;
    const dealId = historyDealId(row);
    if (!dealId) continue;
    counts.set(dealId, (counts.get(dealId) ?? 0) + 1);
  }
  return counts;
}

export function computeAgingBucket(referenceDate: string | null, now = Date.now()): {
  agingDays: number | null;
  agingBucket: AgingBucket | null;
} {
  if (!referenceDate) return { agingDays: null, agingBucket: null };
  const days = Math.floor((now - new Date(referenceDate).getTime()) / (1000 * 60 * 60 * 24));
  const agingBucket: AgingBucket =
    days <= 5 ? "new" : days <= 15 ? "five_days" : days <= 30 ? "fifteen_days" : "thirty_days";
  return { agingDays: days, agingBucket };
}

export function accountOwnerName(
  deal: ZohoDeal,
  accountNames: Map<string, string> | null,
): string | null {
  const parentId = deal.Parent_Client?.id;
  if (parentId && accountNames) {
    const name = accountNames.get(parentId);
    if (name) return name;
  }
  if (!deal.Account_Name) return null;
  return typeof deal.Account_Name === "string" ? deal.Account_Name : deal.Account_Name.name ?? null;
}

export function parentClientName(
  deal: ZohoDeal,
  accountCompanies: Map<string, string> | null,
): string | null {
  const parentId = deal.Parent_Client?.id;
  if (parentId && accountCompanies) return accountCompanies.get(parentId) ?? null;
  return null;
}

export function carrierName(deal: ZohoDeal, carrierNames: Map<string, string> | null): string | null {
  const carrierId = deal.Carrier?.id;
  if (carrierId && carrierNames) return carrierNames.get(carrierId) ?? null;
  return null;
}

export function isTestDeal(
  deal: ZohoDeal,
  accountNames: Map<string, string> | null,
  accountCompanies: Map<string, string> | null,
): boolean {
  const owner = accountOwnerName(deal, accountNames);
  const company = parentClientName(deal, accountCompanies);
  return (
    (owner !== null && owner.toUpperCase().includes("TEST")) ||
    (company !== null && company.toUpperCase().includes("TEST"))
  );
}

export function emptyAmountSplit(): AmountSplit {
  return { underCount: 0, underAmount: 0, overCount: 0, overAmount: 0 };
}

function addAmountSplit(split: AmountSplit, amount: number): void {
  if (claimAmountBand(amount) === "under10k") {
    split.underCount++;
    split.underAmount += amount;
  } else {
    split.overCount++;
    split.overAmount += amount;
  }
}

export function emptyAgingGroup(): AgingGroup {
  return {
    new: 0,
    newAmount: 0,
    fiveDays: 0,
    fiveDaysAmount: 0,
    fifteenDays: 0,
    fifteenDaysAmount: 0,
    thirtyDays: 0,
    thirtyDaysAmount: 0,
    total: 0,
    amount: 0,
    under10kCount: 0,
    under10kAmount: 0,
    over10kCount: 0,
    over10kAmount: 0,
    newSplit: emptyAmountSplit(),
    fiveDaysSplit: emptyAmountSplit(),
    fifteenDaysSplit: emptyAmountSplit(),
    thirtyDaysSplit: emptyAmountSplit(),
    resubmittedOnce: 0,
    resubmittedOnceAmount: 0,
    resubmittedOnceSplit: emptyAmountSplit(),
    resubmittedTwice: 0,
    resubmittedTwiceAmount: 0,
    resubmittedTwiceSplit: emptyAmountSplit(),
    resubmittedThreeOrMore: 0,
    resubmittedThreeOrMoreAmount: 0,
    resubmittedThreeOrMoreSplit: emptyAmountSplit(),
  };
}

function resubmissionCount(deal: ZohoDeal): number | null {
  const raw = deal.No_of_Resubmissions as number | string | null | undefined;
  if (raw == null || raw === "") return null;
  const times = typeof raw === "number" ? raw : Number(raw);
  return Number.isFinite(times) ? times : null;
}

export function resubmissionBucket(times: number | null): ResubmissionBucket | null {
  if (times === 0 || times === 1) return "once";
  if (times === 2) return "twice";
  if (times != null && times >= 3) return "three_or_more";
  return null;
}

function addResubmissionCount(group: AgingGroup, deal: ZohoDeal, amount: number): void {
  const bucket = resubmissionBucket(resubmissionCount(deal));
  if (bucket === "once") {
    group.resubmittedOnce++;
    group.resubmittedOnceAmount += amount;
    addAmountSplit(group.resubmittedOnceSplit, amount);
  } else if (bucket === "twice") {
    group.resubmittedTwice++;
    group.resubmittedTwiceAmount += amount;
    addAmountSplit(group.resubmittedTwiceSplit, amount);
  } else if (bucket === "three_or_more") {
    group.resubmittedThreeOrMore++;
    group.resubmittedThreeOrMoreAmount += amount;
    addAmountSplit(group.resubmittedThreeOrMoreSplit, amount);
  }
}

const CLAIM_AMOUNT_SPLIT = 10_000;

export function claimAmountBand(amount: number | null | undefined): "under10k" | "over10k" {
  return (amount ?? 0) < CLAIM_AMOUNT_SPLIT ? "under10k" : "over10k";
}

function addToAgingGroup(group: AgingGroup, referenceDate: string | null, amount: number, now: number): void {
  group.total++;
  group.amount += amount;
  if (claimAmountBand(amount) === "under10k") {
    group.under10kCount++;
    group.under10kAmount += amount;
  } else {
    group.over10kCount++;
    group.over10kAmount += amount;
  }
  const { agingBucket } = computeAgingBucket(referenceDate, now);
  if (agingBucket === "new") {
    group.new++;
    group.newAmount += amount;
    addAmountSplit(group.newSplit, amount);
  } else if (agingBucket === "five_days") {
    group.fiveDays++;
    group.fiveDaysAmount += amount;
    addAmountSplit(group.fiveDaysSplit, amount);
  } else if (agingBucket === "fifteen_days") {
    group.fifteenDays++;
    group.fifteenDaysAmount += amount;
    addAmountSplit(group.fifteenDaysSplit, amount);
  } else if (agingBucket === "thirty_days") {
    group.thirtyDays++;
    group.thirtyDaysAmount += amount;
    addAmountSplit(group.thirtyDaysSplit, amount);
  }
}

export function buildSummary(
  deals: ZohoDeal[],
  options: {
    accountable?: string;
    accountNames: Map<string, string> | null;
    accountCompanies: Map<string, string> | null;
    lastSyncedAt: string | null;
    cacheReady: boolean;
    refreshing: boolean;
    error: string | null;
    now?: number;
  },
): DashboardSummary {
  const now = options.now ?? Date.now();
  let rows = deals;
  if (options.accountNames) {
    rows = rows.filter((deal) => !isTestDeal(deal, options.accountNames, options.accountCompanies));
  }
  if (options.accountable) {
    rows = rows.filter((deal) => accountOwnerName(deal, options.accountNames) === options.accountable);
  }

  const summary: DashboardSummary = {
    unsent: emptyAgingGroup(),
    sent: emptyAgingGroup(),
    acknowledged: emptyAgingGroup(),
    approved: emptyAgingGroup(),
    pendingClose: emptyAgingGroup(),
    declined: emptyAgingGroup(),
    resubmitted: emptyAgingGroup(),
    totalDeals: rows.length,
    totalAmount: 0,
    lastSyncedAt: options.lastSyncedAt,
    cacheReady: options.cacheReady,
    refreshing: options.refreshing,
    error: options.error,
  };

  for (const deal of rows) {
    const amount = deal.claim_total_open_amount_in_usd ?? 0;
    summary.totalAmount += amount;
    const stage = getClaimStage(deal);
    switch (stage) {
      case "Unsent":
        addToAgingGroup(summary.unsent, deal.claim_date ?? deal.Created_Time, amount, now);
        break;
      case "Sent":
        addToAgingGroup(summary.sent, deal.Follow_Up_Date, amount, now);
        break;
      case "Acknowledged":
        addToAgingGroup(summary.acknowledged, deal.Follow_Up_Date, amount, now);
        break;
      case "Approved":
        addToAgingGroup(summary.approved, deal.Follow_Up_Date, amount, now);
        break;
      case "Pending Close":
        addToAgingGroup(summary.pendingClose, deal.Follow_Up_Date, amount, now);
        break;
      case "Declined":
        addToAgingGroup(summary.declined, deal.Follow_Up_Date, amount, now);
        break;
      case "Resubmitted":
        addToAgingGroup(summary.resubmitted, deal.Follow_Up_Date, amount, now);
        addResubmissionCount(summary.resubmitted, deal, amount);
        break;
      default:
        break;
    }
  }

  return summary;
}

export function enrichDeal(
  raw: ZohoDeal,
  accountNames: Map<string, string> | null,
  accountCompanies: Map<string, string> | null,
  carrierNames: Map<string, string> | null,
  now = Date.now(),
): Deal {
  const stage = getClaimStage(raw);
  const agingDate = stage === "Unsent" ? (raw.claim_date ?? raw.Created_Time) : raw.Follow_Up_Date;
  const { agingDays, agingBucket } = computeAgingBucket(agingDate, now);
  return {
    id: raw.id,
    dealName: raw.Deal_Name,
    claimStage: stage,
    amount: raw.Amount ?? null,
    claimTotalOpenAmountInUsd: raw.claim_total_open_amount_in_usd ?? null,
    accountName: accountOwnerName(raw, accountNames),
    parentClientName: parentClientName(raw, accountCompanies),
    carrierName: carrierName(raw, carrierNames),
    email: raw.Email ?? null,
    phone: raw.Phone ?? null,
    modifiedTime: raw.Modified_Time ?? null,
    followUpDate: raw.Follow_Up_Date ?? null,
    createdTime: raw.Created_Time ?? null,
    claimDate: raw.claim_date ?? null,
    ownerName: raw.Owner?.name ?? null,
    noOfResubmissions: raw.No_of_Resubmissions ?? null,
    agingDays,
    agingBucket,
  };
}

export function filterDeals(deals: Deal[], params: ListDealsParams): Deal[] {
  let rows = deals;
  if (params.claimStage) rows = rows.filter((deal) => deal.claimStage === params.claimStage);
  if (params.aging) rows = rows.filter((deal) => deal.agingBucket === params.aging);
  if (params.amountBand) rows = rows.filter((deal) => claimAmountBand(deal.claimTotalOpenAmountInUsd) === params.amountBand);
  if (params.resubmissions) rows = rows.filter((deal) => resubmissionBucket(deal.noOfResubmissions) === params.resubmissions);
  if (params.accountable) rows = rows.filter((deal) => deal.accountName === params.accountable);
  if (params.search) {
    const query = params.search.toLowerCase();
    rows = rows.filter(
      (deal) =>
        deal.dealName.toLowerCase().includes(query) ||
        (deal.accountName?.toLowerCase().includes(query) ?? false) ||
        (deal.email?.toLowerCase().includes(query) ?? false),
    );
  }
  return rows;
}

export function accountableNames(deals: ZohoDeal[], accountNames: Map<string, string> | null): string[] {
  const names = new Set<string>();
  const visible = accountNames
    ? deals.filter((deal) => !isTestDeal(deal, accountNames, null))
    : deals;
  for (const deal of visible) {
    const name = accountOwnerName(deal, accountNames);
    if (name) names.add(name);
  }
  return [...names].sort((a, b) => a.localeCompare(b));
}

export function monthlyGoalProgress(
  deals: ZohoDeal[],
  goal: MonthlyGoal | null,
  now = new Date(),
): MonthlyGoalProgress {
  const month = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
  const startOfMonth = new Date(now.getFullYear(), now.getMonth(), 1);
  const approvedThisMonth = deals.filter((deal) => {
    if (getClaimStage(deal) !== "Approved") return false;
    if (!deal.Modified_Time) return false;
    return new Date(deal.Modified_Time) >= startOfMonth;
  });
  const actualCount = approvedThisMonth.length;
  const actualAmount = approvedThisMonth.reduce((sum, deal) => sum + (deal.Amount ?? 0), 0);
  const targetCount = goal?.targetCount ?? 0;
  const targetAmount = goal?.targetAmount ?? 0;
  return {
    month,
    targetCount,
    targetAmount,
    actualCount,
    actualAmount,
    percentCount: targetCount > 0 ? Math.round((actualCount / targetCount) * 100) : 0,
    percentAmount: targetAmount > 0 ? Math.round((actualAmount / targetAmount) * 100) : 0,
    goal,
  };
}
