import { historyCursor, resubmittedHistoryQuery, tallyClaimNumberHistory } from "@/lib/claims-logic";
import { coql } from "@/lib/zoho-connection";
import { describeError, errorText } from "@/lib/zoho-response";

interface HistoryPage {
  data?: unknown[];
  info?: { more_records?: boolean };
  code?: string;
  message?: string;
}

let loadedCounts: Map<string, number> | null = null;

export function clearResubmissionCountCache(): void {
  loadedCounts = null;
}

async function readHistoryPage(selectQuery: string): Promise<{ rows: unknown[]; more: boolean }> {
  const response = await coql(selectQuery);
  if (response.status === 204 || response.body == null || response.body === "") return { rows: [], more: false };
  const page = response.body as HistoryPage;
  if (page.code && page.code !== "SUCCESS" && !Array.isArray(page.data)) {
    throw new Error(errorText(page.message) || page.code);
  }
  if (!Array.isArray(page.data)) throw new Error("Claim Stage History returned an invalid response");
  const more = typeof page.info?.more_records === "boolean" ? page.info.more_records : page.data.length >= 200;
  return { rows: page.data, more };
}

async function fetchResubmittedHistory(claimId: string | null, onProgress?: (message: string) => void): Promise<unknown[]> {
  const rows: unknown[] = [];
  let lastId: string | null = null;
  for (;;) {
    const page = await readHistoryPage(resubmittedHistoryQuery(lastId, claimId));
    if (page.rows.length === 0) break;
    rows.push(...page.rows);
    onProgress?.(`Counting resubmittals… ${rows.length.toLocaleString()}`);
    const cursor = historyCursor(page.rows as Array<{ id?: string }>);
    if (!cursor) break;
    if (cursor === lastId) throw new Error("Claim Stage History returned an invalid pagination cursor");
    lastId = cursor;
  }
  return rows;
}

export async function loadResubmissionCounts(onProgress: (message: string) => void): Promise<Map<string, number>> {
  if (loadedCounts) return loadedCounts;
  try {
    onProgress("Counting resubmittals…");
    loadedCounts = tallyClaimNumberHistory(await fetchResubmittedHistory(null, onProgress));
    return loadedCounts;
  } catch (error) {
    loadedCounts = null;
    throw new Error(describeError(error));
  }
}

export async function countDealResubmissions(dealId: string): Promise<number> {
  if (!/^\d+$/.test(dealId)) throw new Error("Invalid claim id");
  if (loadedCounts) return loadedCounts.get(dealId) ?? 0;
  const counts = tallyClaimNumberHistory(await fetchResubmittedHistory(dealId));
  return counts.get(dealId) ?? 0;
}
