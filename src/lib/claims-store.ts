import {
  accountableNames,
  buildSummary,
  enrichDeal,
  filterDeals,
  getClaimStage,
  isTestDeal,
  monthlyGoalProgress,
  type DashboardSummary,
  type Deal,
  type ListDealsParams,
  type MonthlyGoalProgress,
  type ZohoDeal,
} from "@/lib/claims-logic";
import { goalForMonth } from "@/lib/goals-store";
import { clearResubmissionCountCache, countDealResubmissions, loadResubmissionCounts } from "@/lib/history-counts";
import { coql, connectionAvailable, crmProxyEnabled, probeCrmConnection, whenZohoReady, zohoBridgeStatus } from "@/lib/zoho-connection";
import { describeError, errorText } from "@/lib/zoho-response";

const CACHE_TTL_MS = 10 * 60 * 1000;
const COQL_LIMIT = 200;
const PIPELINE_STAGES = ["Unsent", "Sent", "Acknowledged", "Approved", "Pending Close", "Declined", "Resubmitted"] as const;

function isOpenClaim(deal: ZohoDeal): boolean {
  const status = typeof deal.claim_status_definition === "string" ? deal.claim_status_definition.trim().toLowerCase() : "";
  return status === "" || status === "open";
}
const DEAL_WORKERS = 3;
const DB_NAME = "crm-dashboard";
const STORE = "snapshots";
const SNAPSHOT_KEY = "open-claims-v4";

const FULL_FIELDS =
  "Deal_Name, Claim_Stage, claim_date, Amount, claim_total_open_amount_in_usd, Account_Name, claim_status_definition, Modified_Time, Created_Time, Owner, Follow_Up_Date, Parent_Client, Carrier";

interface Snapshot {
  version: 1;
  deals: ZohoDeal[];
  accountNames: [string, string][];
  accountCompanies: [string, string][];
  carrierNames: [string, string][];
  fetchedAt: number;
}

let deals: ZohoDeal[] = [];
let accountNames: Map<string, string> | null = null;
let accountCompanies: Map<string, string> | null = null;
let carrierNames: Map<string, string> | null = null;
let fetchedAt = 0;
let refreshing = false;
let lastError: string | null = null;
let retryAfter = 0;
let outsideWidget = false;
let historyLoaded = false;
let historyFlight: Promise<void> | null = null;
let historyGeneration = 0;

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains(STORE)) {
        request.result.createObjectStore(STORE);
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function restoreSnapshot(): Promise<void> {
  try {
    const db = await openDatabase();
    const snapshot = await new Promise<Snapshot | undefined>((resolve, reject) => {
      const tx = db.transaction(STORE, "readonly");
      const request = tx.objectStore(STORE).get(SNAPSHOT_KEY);
      request.onsuccess = () => resolve(request.result as Snapshot | undefined);
      request.onerror = () => reject(request.error);
    });
    db.close();
    if (!snapshot || snapshot.version !== 1 || !Array.isArray(snapshot.deals) || snapshot.fetchedAt <= 0) return;
    deals = snapshot.deals;
    accountNames = new Map(snapshot.accountNames);
    accountCompanies = new Map(snapshot.accountCompanies);
    carrierNames = new Map(snapshot.carrierNames);
    fetchedAt = snapshot.fetchedAt;
    historyLoaded = countsAreStamped(deals);
  } catch {
    // A private window or a failed snapshot should still allow a live Zoho fetch.
  }
}

async function persistSnapshot(snapshot: Snapshot): Promise<void> {
  try {
    const db = await openDatabase();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE, "readwrite");
      tx.objectStore(STORE).put(snapshot, SNAPSHOT_KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  } catch {
    // The in-memory snapshot is still usable for this session.
  }
}

function publish(nextDeals: ZohoDeal[], owners: Map<string, string>, companies: Map<string, string>, carriers: Map<string, string>, at: number): void {
  deals = nextDeals;
  accountNames = owners;
  accountCompanies = companies;
  carrierNames = carriers;
  fetchedAt = at;
  refreshing = false;
  lastError = null;
  historyLoaded = countsAreStamped(nextDeals);
  historyFlight = null;
  historyGeneration += 1;
  historyProgress = "";
}

function visibleDeals(): ZohoDeal[] {
  if (!accountNames || !accountCompanies) return deals;
  return deals.filter((deal) => !isTestDeal(deal, accountNames, accountCompanies));
}

function cacheReady(): boolean {
  if (outsideWidget) return true;
  return fetchedAt > 0 && accountNames !== null && accountCompanies !== null && carrierNames !== null && (deals.length > 0 || !lastError);
}

interface PublishedBoard {
  version: 1;
  fetchedAt: number;
  accountables: string[];
  all: DashboardSummary;
  byAccountable: Record<string, DashboardSummary>;
  approvedThisMonth: { count: number; amount: number };
}

let publishedBoard: PublishedBoard | null = null;

export function summaryForAccountable(accountable?: string): DashboardSummary | null {
  if (!publishedBoard && !(deals.length > 0 && accountNames)) return null;
  return currentSummary(accountable);
}

function currentSummary(accountable?: string): DashboardSummary {
  if (publishedBoard && (deals.length === 0 || !accountNames)) {
    const picked = accountable ? publishedBoard.byAccountable[accountable] : publishedBoard.all;
    if (picked) {
      return { ...picked, cacheReady: true, refreshing, error: null };
    }
  }
  return buildSummary(visibleDeals(), {
    accountable,
    accountNames,
    accountCompanies,
    lastSyncedAt: fetchedAt > 0 ? new Date(fetchedAt).toISOString() : null,
    cacheReady: cacheReady(),
    refreshing,
    error: lastError,
  });
}

interface CoqlPage<T> {
  data?: T[];
  info?: { more_records?: boolean };
  code?: string;
  message?: string;
  details?: { limit?: number };
}

interface CoqlRows<T> {
  rows: T[];
  more: boolean;
  hitCap: boolean;
}

interface AccountRow {
  id: string;
  Account_Name?: string | null;
  Parent_Client_Owner?: string | { name: string } | null;
}

interface CarrierRow {
  id: string;
  Name?: string | null;
}

async function readPage<T>(selectQuery: string): Promise<CoqlRows<T>> {
  let response: { status: number; body: unknown };
  try {
    response = await coql(selectQuery);
  } catch (error) {
    const message = describeError(error);
    if (/limit exceeded/i.test(message)) return { rows: [], more: false, hitCap: true };
    throw new Error(message);
  }
  if (response.status === 204 || response.body == null || response.body === "") {
    return { rows: [], more: false, hitCap: false };
  }
  const page = response.body as CoqlPage<T>;
  if (page.code && page.code !== "SUCCESS") {
    if (page.code === "LIMIT_EXCEEDED" && (page.details?.limit ?? 0) >= 10_000) {
      return { rows: Array.isArray(page.data) ? page.data : [], more: false, hitCap: true };
    }
    throw new Error(errorText(page.message) || `Zoho COQL ${response.status}`);
  }
  if (!Array.isArray(page.data)) throw new Error("Zoho COQL returned an invalid response");
  const more = typeof page.info?.more_records === "boolean" ? page.info.more_records : page.data.length >= 200;
  return { rows: page.data, more, hitCap: false };
}

async function fetchStage(stage: string): Promise<ZohoDeal[]> {
  const records: ZohoDeal[] = [];
  let lastId: string | null = null;
  for (;;) {
    const where: string = lastId ? `Claim_Stage = '${stage}' AND id > '${lastId}'` : `Claim_Stage = '${stage}'`;
    const selectQuery = `SELECT ${FULL_FIELDS} FROM Deals WHERE ${where} ORDER BY id ASC LIMIT ${COQL_LIMIT}`;
    const page: CoqlRows<ZohoDeal> = await readPage<ZohoDeal>(selectQuery);
    if (page.hitCap) throw new Error(`Zoho ${stage} claims exceeded the COQL page cap before the list was complete.`);
    if (page.rows.length === 0) break;
    for (const deal of page.rows) {
      if (isOpenClaim(deal)) records.push(deal);
    }
    if (!page.more) break;
    const cursor: string | undefined = page.rows[page.rows.length - 1]?.id;
    if (!cursor) throw new Error(`Zoho ${stage} claims returned an invalid pagination cursor`);
    lastId = cursor;
  }
  return records;
}

async function fetchOpenClaims(): Promise<ZohoDeal[]> {
  const seen = new Set<string>();
  const all: ZohoDeal[] = [];
  let nextStage = 0;

  const worker = async (): Promise<void> => {
    for (;;) {
      const index = nextStage++;
      if (index >= PIPELINE_STAGES.length) return;
      const records = await fetchStage(PIPELINE_STAGES[index]);
      for (const deal of records) {
        if (seen.has(deal.id)) continue;
        seen.add(deal.id);
        all.push(deal);
      }
    }
  };

  await Promise.all(Array.from({ length: DEAL_WORKERS }, () => worker()));
  return all;
}

async function fetchAccountNames(): Promise<{ owners: Map<string, string>; companies: Map<string, string> }> {
  const owners = new Map<string, string>();
  const companies = new Map<string, string>();
  let lastId: string | null = null;
  for (;;) {
    const where: string = lastId ? `id > '${lastId}'` : "id is not null";
    const selectQuery = `SELECT id, Account_Name, Parent_Client_Owner FROM Accounts WHERE ${where} ORDER BY id ASC LIMIT 200`;
    const page: CoqlRows<AccountRow> = await readPage<AccountRow>(selectQuery);
    if (page.rows.length === 0) break;
    for (const account of page.rows) {
      if (!account.id) continue;
      if (account.Account_Name) companies.set(account.id, account.Account_Name);
      if (account.Parent_Client_Owner) {
        const name =
          typeof account.Parent_Client_Owner === "string"
            ? account.Parent_Client_Owner
            : account.Parent_Client_Owner.name ?? null;
        if (name) owners.set(account.id, name);
      }
    }
    if (!page.more) break;
    const cursor: string | undefined = page.rows[page.rows.length - 1]?.id;
    if (!cursor) throw new Error("Zoho Accounts COQL returned an invalid pagination cursor");
    lastId = cursor;
  }
  return { owners, companies };
}

async function fetchCarrierNames(): Promise<Map<string, string>> {
  const names = new Map<string, string>();
  let lastId: string | null = null;
  for (;;) {
    const where: string = lastId ? `id > '${lastId}'` : "id is not null";
    const selectQuery = `SELECT id, Name FROM Carriers WHERE ${where} ORDER BY id ASC LIMIT 200`;
    const page: CoqlRows<CarrierRow> = await readPage<CarrierRow>(selectQuery);
    if (page.rows.length === 0) break;
    for (const carrier of page.rows) {
      if (carrier.id && carrier.Name) names.set(carrier.id, carrier.Name);
    }
    if (!page.more) break;
    const cursor: string | undefined = page.rows[page.rows.length - 1]?.id;
    if (!cursor) throw new Error("Zoho Carriers COQL returned an invalid pagination cursor");
    lastId = cursor;
  }
  return names;
}

let historyProgress = "";

function countsAreStamped(rows: ZohoDeal[]): boolean {
  return rows.every((deal) => getClaimStage(deal) !== "Resubmitted" || typeof deal.No_of_Resubmissions === "number");
}

export function resubmissionProgress(): string {
  return historyProgress;
}

async function stampResubmissionCounts(rows: ZohoDeal[]): Promise<void> {
  clearResubmissionCountCache();
  historyProgress = "Counting resubmittals…";
  const counts = await loadResubmissionCounts((message) => {
    historyProgress = message;
  });
  for (const deal of rows) {
    if (getClaimStage(deal) === "Resubmitted") deal.No_of_Resubmissions = counts.get(deal.id) ?? 0;
  }
  historyProgress = "";
}

export function resubmissionCountsReady(): boolean {
  return historyLoaded;
}

export async function ensureResubmissionCounts(): Promise<void> {
  await prepare();
  if (refreshing) {
    await new Promise<void>((resolve) => {
      const timer = window.setInterval(() => {
        if (!refreshing) {
          window.clearInterval(timer);
          resolve();
        }
      }, 200);
    });
  }
  if (historyLoaded) return;
  const generation = historyGeneration;
  if (!historyFlight) {
    historyFlight = stampResubmissionCounts(deals).then(
      () => {
        if (generation !== historyGeneration) return;
        historyLoaded = true;
        historyProgress = "";
        historyFlight = null;
      },
      (error: unknown) => {
        if (generation === historyGeneration) {
          historyFlight = null;
          historyProgress = "";
        }
        throw error;
      },
    );
  }
  await historyFlight;
}

export async function countClaimResubmissions(dealId: string): Promise<number> {
  await prepare();
  return countDealResubmissions(dealId);
}

async function fetchAndPublish(): Promise<void> {
  const [openDeals, accounts, carriers] = await Promise.all([
    fetchOpenClaims(),
    fetchAccountNames(),
    fetchCarrierNames(),
  ]);
  const nextDeals = openDeals;
  if (nextDeals.length === 0) {
    lastError = "Zoho returned no open claims. The query completed without claim rows.";
    refreshing = false;
    historyProgress = "";
    return;
  }
  await stampResubmissionCounts(nextDeals);
  const at = Date.now();
  publish(nextDeals, accounts.owners, accounts.companies, carriers, at);
  await persistSnapshot({
    version: 1,
    deals: nextDeals,
    accountNames: [...accounts.owners],
    accountCompanies: [...accounts.companies],
    carrierNames: [...carriers],
    fetchedAt: at,
  });
}

function beginRefresh(owned = false): boolean {
  if (refreshing && !owned) return false;
  refreshing = true;
  void fetchAndPublish()
    .catch((error: unknown) => {
      lastError = describeError(error);
      refreshing = false;
      historyProgress = "";
      retryAfter = Date.now() + 2 * 60 * 1000;
    });
  return true;
}

function canLoadClaims(): boolean {
  return connectionAvailable() || crmProxyEnabled();
}

type ClaimsSource = "live" | "published" | "none";

let publishedLoadedAt = 0;
let publishedFlight: Promise<boolean> | null = null;

function publishedFileUrl(fileName: string): string {
  const url = new URL(`./${fileName}`, window.location.href);
  url.searchParams.set("t", String(Date.now()));
  return url.toString();
}

async function fetchPublishedSnapshot(): Promise<boolean> {
  try {
    const response = await fetch(publishedFileUrl("snapshot.json"), { cache: "no-store" });
    if (!response.ok) return false;
    const snapshot = (await response.json()) as Snapshot;
    if (snapshot.version !== 1 || !Array.isArray(snapshot.deals) || snapshot.fetchedAt <= 0) return false;
    if (!Array.isArray(snapshot.accountNames) || !Array.isArray(snapshot.accountCompanies) || !Array.isArray(snapshot.carrierNames)) return false;
    publish(snapshot.deals, new Map(snapshot.accountNames), new Map(snapshot.accountCompanies), new Map(snapshot.carrierNames), snapshot.fetchedAt);
    publishedLoadedAt = Date.now();
    return true;
  } catch {
    return false;
  }
}

async function loadPublishedSnapshot(force: boolean): Promise<boolean> {
  if (!force && publishedLoadedAt > 0 && Date.now() - publishedLoadedAt < CACHE_TTL_MS) return true;
  if (publishedFlight) {
    const ready = await publishedFlight;
    if (!force || Date.now() - publishedLoadedAt < 5_000) return ready;
  }
  const flight = fetchPublishedSnapshot();
  publishedFlight = flight;
  try {
    return await flight;
  } finally {
    if (publishedFlight === flight) publishedFlight = null;
  }
}

let summaryLoadedAt = 0;
let summaryFlight: Promise<boolean> | null = null;

function isPublishedBoard(value: unknown): value is PublishedBoard {
  if (!value || typeof value !== "object") return false;
  const board = value as PublishedBoard;
  return board.version === 1 && board.fetchedAt > 0 && Array.isArray(board.accountables) && Boolean(board.all) && Boolean(board.byAccountable) && Boolean(board.approvedThisMonth);
}

async function fetchPublishedSummary(): Promise<boolean> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), 12_000);
  try {
    const response = await fetch(publishedFileUrl("summary.json"), { cache: "no-store", signal: controller.signal });
    if (!response.ok) return false;
    const board = (await response.json()) as unknown;
    if (!isPublishedBoard(board)) return false;
    publishedBoard = board;
    fetchedAt = board.fetchedAt;
    lastError = null;
    historyLoaded = true;
    summaryLoadedAt = Date.now();
    void loadPublishedLists(false);
    return true;
  } catch {
    return false;
  } finally {
    window.clearTimeout(timer);
  }
}

async function loadPublishedSummary(force: boolean): Promise<boolean> {
  if (!force && summaryLoadedAt > 0 && Date.now() - summaryLoadedAt < CACHE_TTL_MS) return true;
  if (summaryFlight) {
    const ready = await summaryFlight;
    if (!force || Date.now() - summaryLoadedAt < 5_000) return ready;
  }
  const flight = fetchPublishedSummary();
  summaryFlight = flight;
  try {
    return await flight;
  } finally {
    if (summaryFlight === flight) summaryFlight = null;
  }
}

async function waitForClaimsSource(reloadPublished = false): Promise<ClaimsSource> {
  if (await loadPublishedSummary(reloadPublished)) return "published";
  await whenZohoReady();
  const waitUntil = Date.now() + (window.self === window.top ? 0 : 20_000);
  while (!canLoadClaims() && Date.now() < waitUntil) {
    await new Promise((resolve) => window.setTimeout(resolve, 250));
  }
  if (canLoadClaims()) return "live";
  if (window.self !== window.top && (await probeCrmConnection())) return "live";
  if (await loadPublishedSnapshot(reloadPublished)) return "published";
  return "none";
}

function outsideWidgetMessage(): string {
  if (window.self !== window.top) {
    return `Zoho did not connect to this page. Open it from the web tab widget, with serviceOrigin added by Zoho. (${zohoBridgeStatus()})`;
  }
  return "Open this dashboard as a Zoho CRM web tab so it can load claims through the zdbconnection connection.";
}

function ensureFresh(): void {
  if (refreshing || outsideWidget) return;
  if (fetchedAt > 0 && Date.now() - fetchedAt < CACHE_TTL_MS) return;
  if (Date.now() < retryAfter) return;
  beginRefresh();
}

function discardStoredDeals(): void {
  void openDatabase()
    .then(async (db) => {
      await new Promise<void>((resolve) => {
        const tx = db.transaction(STORE, "readwrite");
        tx.objectStore(STORE).delete(SNAPSHOT_KEY);
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      });
      db.close();
    })
    .catch(() => undefined);
}

discardStoredDeals();

async function openClaimsSource(reloadPublished = false): Promise<ClaimsSource> {
  const source = await waitForClaimsSource(reloadPublished);
  if (source === "none") {
    outsideWidget = true;
    if (fetchedAt === 0) lastError = outsideWidgetMessage();
    return source;
  }
  outsideWidget = false;
  if (source === "live") ensureFresh();
  return source;
}

let sourceFlight: Promise<ClaimsSource> | null = null;

function startSource(): Promise<ClaimsSource> {
  if (sourceFlight) return sourceFlight;
  sourceFlight = openClaimsSource().finally(() => {
    sourceFlight = null;
  });
  return sourceFlight;
}

void startSource();

async function prepare(): Promise<void> {
  await startSource();
}

let publishedDeals: Deal[] | null = null;
let listsFlight: Promise<boolean> | null = null;

function textOrNull(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
}

function dealFromListRow(row: unknown[]): Deal {
  const bucket = textOrNull(row[10]);
  return {
    id: String(row[0] ?? ""),
    dealName: String(row[1] ?? ""),
    claimStage: textOrNull(row[2]),
    amount: null,
    claimTotalOpenAmountInUsd: typeof row[3] === "number" ? row[3] : null,
    accountName: textOrNull(row[4]),
    parentClientName: textOrNull(row[5]),
    carrierName: textOrNull(row[6]),
    email: textOrNull(row[12]),
    phone: null,
    modifiedTime: null,
    followUpDate: textOrNull(row[8]),
    createdTime: textOrNull(row[9]),
    claimDate: textOrNull(row[7]),
    ownerName: null,
    noOfResubmissions: typeof row[11] === "number" ? row[11] : null,
    agingDays: null,
    agingBucket: bucket === "new" || bucket === "five_days" || bucket === "fifteen_days" || bucket === "thirty_days" ? bucket : null,
  };
}

async function fetchPublishedLists(): Promise<boolean> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), 30_000);
  try {
    const response = await fetch(publishedFileUrl("lists.json"), { cache: "no-store", signal: controller.signal });
    if (!response.ok) return false;
    const body = (await response.json()) as { version?: number; rows?: unknown[] };
    if (body.version !== 1 || !Array.isArray(body.rows)) return false;
    publishedDeals = body.rows.filter(Array.isArray).map((row) => dealFromListRow(row));
    return publishedDeals.length > 0;
  } catch {
    return false;
  } finally {
    window.clearTimeout(timer);
  }
}

function loadPublishedLists(force: boolean): Promise<boolean> {
  if (!force && publishedDeals && publishedDeals.length > 0) return Promise.resolve(true);
  if (!force && listsFlight) return listsFlight;
  const flight = fetchPublishedLists().finally(() => {
    if (listsFlight === flight) listsFlight = null;
  });
  listsFlight = flight;
  return flight;
}

async function ensureDeals(): Promise<void> {
  if (publishedDeals && publishedDeals.length > 0) return;
  if (deals.length > 0 && accountNames && accountCompanies && carrierNames) return;
  if (await loadPublishedLists(false)) return;
  const loaded = await loadPublishedSnapshot(false);
  if (!loaded) throw new Error("The claims list could not be loaded.");
}

export async function fetchDashboardSummary(accountable?: string): Promise<DashboardSummary> {
  await prepare();
  return currentSummary(accountable);
}

export async function fetchAccountables(): Promise<string[]> {
  await prepare();
  if (publishedBoard && deals.length === 0) return publishedBoard.accountables;
  return accountableNames(visibleDeals(), accountNames);
}

export async function fetchMonthlyGoal(): Promise<MonthlyGoalProgress> {
  await prepare();
  const now = new Date();
  const month = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
  const goal = goalForMonth(month);
  if (publishedBoard && deals.length === 0) {
    const targetCount = goal?.targetCount ?? 0;
    const targetAmount = goal?.targetAmount ?? 0;
    const actualCount = publishedBoard.approvedThisMonth.count;
    const actualAmount = publishedBoard.approvedThisMonth.amount;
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
  return monthlyGoalProgress(visibleDeals(), goal, now);
}

function listedDeals(): Deal[] {
  if (publishedDeals && publishedDeals.length > 0 && deals.length === 0) return publishedDeals;
  return visibleDeals().map((deal) => enrichDeal(deal, accountNames, accountCompanies, carrierNames));
}

export async function fetchDeals(params: ListDealsParams): Promise<Deal[]> {
  await prepare();
  await ensureDeals();
  return filterDeals(listedDeals(), params);
}

export async function fetchDeal(id: string): Promise<Deal | null> {
  await prepare();
  await ensureDeals();
  return listedDeals().find((deal) => deal.id === id) ?? null;
}

const GITHUB_REPO = "maksym-tetheree/crm_dashboard";
const GITHUB_WORKFLOW = "pages.yml";
const SYNC_TOPIC = "crm-dashboard-9c4e7a2b6d18";

function dispatchToken(): string {
  return String(import.meta.env.VITE_DISPATCH_TOKEN ?? "").trim();
}

function githubHeaders(token: string): HeadersInit {
  return {
    Authorization: `Bearer ${token}`,
    Accept: "application/vnd.github+json",
    "X-GitHub-Api-Version": "2022-11-28",
  };
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => window.setTimeout(resolve, ms));
}

async function liveSyncAvailable(): Promise<boolean> {
  if (crmProxyEnabled()) return true;
  if (window.self === window.top) return false;
  const probe = probeCrmConnection();
  const timeout = new Promise<boolean>((resolve) => window.setTimeout(() => resolve(false), 3_000));
  return Promise.race([probe, timeout]);
}

interface WorkflowRun {
  id?: number;
  created_at?: string;
  conclusion?: string | null;
}

function newestWorkflowRun(runs: WorkflowRun[], startedAt: number): WorkflowRun | undefined {
  return runs
    .filter((run) => {
      const created = Date.parse(run.created_at ?? "");
      return Number.isFinite(created) && created >= startedAt - 20_000;
    })
    .sort((left, right) => Date.parse(right.created_at ?? "") - Date.parse(left.created_at ?? ""))[0];
}

async function waitForExportRun(token: string, startedAt: number): Promise<void> {
  const deadline = Date.now() + 4 * 60 * 1000;
  let cancelledId = 0;
  let cancelledAt = 0;
  while (Date.now() < deadline) {
    const response = await fetch(
      `https://api.github.com/repos/${GITHUB_REPO}/actions/workflows/${GITHUB_WORKFLOW}/runs?per_page=8`,
      { headers: githubHeaders(token), cache: "no-store" },
    );
    if (response.ok) {
      const body = (await response.json()) as { workflow_runs?: WorkflowRun[] };
      const run = newestWorkflowRun(body.workflow_runs ?? [], startedAt);
      if (run?.conclusion === "success") return;
      if (run?.conclusion === "failure") throw new Error("The Zoho export did not finish.");
      if (run?.conclusion === "cancelled" && run.id) {
        if (cancelledId !== run.id) {
          cancelledId = run.id;
          cancelledAt = Date.now();
        } else if (Date.now() - cancelledAt > 20_000) {
          throw new Error("The Zoho export did not finish.");
        }
      }
    }
    await delay(4_000);
  }
  throw new Error("The Zoho export took too long.");
}

async function waitForNewerSummary(previousFetchedAt: number, timeoutMs: number): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const loaded = await fetchPublishedSummary();
    if (loaded && fetchedAt > previousFetchedAt) return true;
    await delay(4_000);
  }
  return false;
}

let summaryWatch = 0;

function watchForPublishedUpdate(previousFetchedAt: number): void {
  if (summaryWatch) window.clearInterval(summaryWatch);
  const deadline = Date.now() + 8 * 60 * 1000;
  summaryWatch = window.setInterval(() => {
    if (Date.now() > deadline) {
      window.clearInterval(summaryWatch);
      summaryWatch = 0;
      return;
    }
    void fetchPublishedSummary().then(async (loaded) => {
      if (!loaded || fetchedAt <= previousFetchedAt) return;
      window.clearInterval(summaryWatch);
      summaryWatch = 0;
      await loadPublishedLists(true);
      window.dispatchEvent(new CustomEvent("crm-dashboard-synced"));
    });
  }, 10_000);
}

async function requestPublishedExport(): Promise<boolean> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), 10_000);
  try {
    const token = dispatchToken();
    if (token) {
      const response = await fetch(`https://api.github.com/repos/${GITHUB_REPO}/actions/workflows/${GITHUB_WORKFLOW}/dispatches`, {
        method: "POST",
        headers: { ...githubHeaders(token), "Content-Type": "application/json" },
        body: JSON.stringify({ ref: "main" }),
        signal: controller.signal,
      });
      if (response.status !== 204) throw new Error("The Zoho export could not be started.");
      return true;
    }
    const response = await fetch(`https://ntfy.sh/${SYNC_TOPIC}`, {
      method: "POST",
      body: "sync",
      headers: { "Content-Type": "text/plain" },
      signal: controller.signal,
    });
    if (!response.ok) throw new Error("The Zoho export could not be started.");
    return false;
  } finally {
    window.clearTimeout(timer);
  }
}

async function syncFromPublishedFiles(previousFetchedAt: number): Promise<boolean> {
  historyProgress = "Starting the Zoho export…";
  const startedAt = Date.now();
  const immediate = await requestPublishedExport();
  historyProgress = "Pulling open claims from Zoho…";
  if (immediate) await waitForExportRun(dispatchToken(), startedAt);
  const fresh = await waitForNewerSummary(previousFetchedAt, immediate ? 45_000 : 25_000);
  if (!fresh) {
    watchForPublishedUpdate(previousFetchedAt);
    return false;
  }
  historyProgress = "Loading the new claims…";
  const loaded = await loadPublishedLists(true);
  if (!loaded) throw new Error("The claims list could not be loaded.");
  return true;
}

export async function refreshFromZoho(): Promise<{ message: string; started: boolean; updated: boolean }> {
  if (refreshing) return { message: "Refresh already in progress", started: false, updated: false };
  refreshing = true;
  historyProgress = "Checking the Zoho connection…";
  const previousFetchedAt = fetchedAt;
  try {
    if (await liveSyncAvailable()) {
      historyProgress = "Pulling open claims from Zoho…";
      let timer = 0;
      try {
        await Promise.race([
          fetchAndPublish(),
          new Promise<void>((_, reject) => {
            timer = window.setTimeout(() => reject(new Error("Zoho took too long to return the claims.")), 45_000);
          }),
        ]);
      } catch {
        // The published export below still requests a fresh snapshot.
      } finally {
        window.clearTimeout(timer);
      }
      if (fetchedAt > previousFetchedAt && !lastError) return { message: "Refresh finished", started: true, updated: true };
    }
    const updated = await syncFromPublishedFiles(previousFetchedAt);
    return { message: updated ? "Refresh finished" : "Export started", started: true, updated };
  } finally {
    historyProgress = "";
    refreshing = false;
  }
}
