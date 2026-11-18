import { describeError, parseConnectionResponse, type CoqlPayload } from "./zoho-response.ts";

const RELATED_PAGE_SIZE = 200;
const CRM_API_ROOT = "https://www.zohoapis.com";

export type RelatedRecordsRequest = {
  url: string;
  params: { fields: string; page: string; per_page: string };
};

/** v8 Get Related Records: GET /crm/v8/Deals/{dealId}/{relatedList}?fields=&page=&per_page= */
export function relatedRecordsRequest(dealId: string, relatedList: string, page: number, fields: string): RelatedRecordsRequest {
  return {
    url: `${CRM_API_ROOT}/crm/v8/Deals/${encodeURIComponent(dealId)}/${relatedList}`,
    params: { fields, page: String(page), per_page: String(RELATED_PAGE_SIZE) },
  };
}

type RelatedMode = "http" | "sdk";

export type RelatedClient = {
  httpGet?: (request: RelatedRecordsRequest) => Promise<unknown>;
  getRelatedRecords?: (input: {
    Entity: "Deals";
    RecordID: string;
    RelatedList: string;
    page: number;
    per_page: number;
    fields: string;
  }) => Promise<unknown>;
};

const relatedModeBox: { current: RelatedMode | null } = { current: null };

async function attempt(work: () => Promise<CoqlPayload>): Promise<{ ok: true; payload: CoqlPayload } | { ok: false; error: string }> {
  try {
    return { ok: true, payload: await work() };
  } catch (error) {
    const message = describeError(error);
    if (/NO_DATA|no records|204/i.test(message)) return { ok: true, payload: { data: [] } };
    return { ok: false, error: message || "Zoho related list returned no records" };
  }
}

export async function readRelatedRecords(
  client: RelatedClient,
  dealId: string,
  relatedList: string,
  page: number,
  fields: string,
  modeBox: { current: RelatedMode | null } = relatedModeBox,
): Promise<CoqlPayload> {
  const request = relatedRecordsRequest(dealId, relatedList, page, fields);
  const viaHttp = async (): Promise<CoqlPayload> => {
    if (typeof client.httpGet !== "function") throw new Error("Zoho HTTP get is not available in this widget");
    return parseConnectionResponse(await client.httpGet(request));
  };
  const viaSdk = async (): Promise<CoqlPayload> => {
    if (typeof client.getRelatedRecords !== "function") throw new Error("Zoho related records are not available in this widget");
    return parseConnectionResponse(
      await client.getRelatedRecords({
        Entity: "Deals",
        RecordID: dealId,
        RelatedList: relatedList,
        page,
        per_page: RELATED_PAGE_SIZE,
        fields,
      }),
    );
  };
  const order: RelatedMode[] = modeBox.current ? [modeBox.current] : ["http", "sdk"];
  let lastError = "Zoho related list returned no records";
  for (const mode of order) {
    const result = await attempt(mode === "http" ? viaHttp : viaSdk);
    if (result.ok) {
      modeBox.current = mode;
      return result.payload;
    }
    lastError = result.error;
    if (modeBox.current) break;
  }
  throw new Error(lastError);
}
