import assert from "node:assert/strict";
import test from "node:test";
import { readRelatedRecords, relatedRecordsRequest, type RelatedClient } from "./related-records.ts";

test("related records use the v8 deal url and the required fields param", () => {
  const request = relatedRecordsRequest("5540654000130215213", "Claim_Stage_History", 2, "Claim_Stage");
  assert.equal(request.url, "https://www.zohoapis.com/crm/v8/Deals/5540654000130215213/Claim_Stage_History");
  assert.deepEqual(request.params, { fields: "Claim_Stage", page: "2", per_page: "200" });
});

test("a v8 HTTP response is used and the connection is never called", async () => {
  let sdkCalls = 0;
  const mode = { current: null as "http" | "sdk" | null };
  const client: RelatedClient = {
    httpGet: async (request) => {
      assert.equal(request.url, "https://www.zohoapis.com/crm/v8/Deals/99/Claim_Stage_History");
      assert.equal(request.params.fields, "Claim_Stage");
      return { data: [{ Claim_Stage: "Resubmitted" }], info: { more_records: false, count: 1, page: 1, per_page: 200 } };
    },
    getRelatedRecords: async () => {
      sdkCalls += 1;
      return { data: [] };
    },
  };
  const payload = await readRelatedRecords(client, "99", "Claim_Stage_History", 1, "Claim_Stage", mode);
  assert.equal(sdkCalls, 0);
  assert.equal(mode.current, "http");
  assert.equal(Array.isArray(payload.data) ? payload.data.length : 0, 1);
});

test("Authentication failed from the v8 call falls back to related records for that deal id", async () => {
  const seen: Array<{ Entity: string; RecordID: string; RelatedList: string }> = [];
  const mode = { current: null as "http" | "sdk" | null };
  const client: RelatedClient = {
    httpGet: async () => {
      throw new Error("Authentication failed");
    },
    getRelatedRecords: async (input) => {
      seen.push({ Entity: input.Entity, RecordID: input.RecordID, RelatedList: input.RelatedList });
      return { data: [{ Claim_Stage: "Resubmitted" }, { Claim_Stage: "Sent" }], info: { more_records: false } };
    },
  };
  const payload = await readRelatedRecords(client, "deal-9", "Claim_Stage_History", 1, "Claim_Stage", mode);
  assert.deepEqual(seen, [{ Entity: "Deals", RecordID: "deal-9", RelatedList: "Claim_Stage_History" }]);
  assert.equal(mode.current, "sdk");
  assert.equal(Array.isArray(payload.data) ? payload.data.length : 0, 2);

  seen.length = 0;
  await readRelatedRecords(client, "deal-2", "Claim_Stage_History", 1, "Claim_Stage", mode);
  assert.equal(seen.length, 1);
  assert.equal(seen[0]?.RecordID, "deal-2");
});
