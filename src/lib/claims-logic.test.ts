import assert from "node:assert/strict";
import test from "node:test";
import { buildSummary, computeAgingBucket, countResubmittedHistory, discoverHistoryQuery, filterDeals, historyCursor, historyDealId, monthlyGoalProgress, resubmittedHistoryQuery, tallyClaimNumberHistory, tallyResubmittedHistory, type Deal, type ZohoDeal } from "./claims-logic.ts";

const NOW = Date.parse("2026-10-07T12:00:00.000Z");

function daysAgo(days: number): string {
  return new Date(NOW - days * 24 * 60 * 60 * 1000).toISOString();
}

test("aging buckets match the claims report windows", () => {
  assert.equal(computeAgingBucket(daysAgo(0), NOW).agingBucket, "new");
  assert.equal(computeAgingBucket(daysAgo(5), NOW).agingBucket, "new");
  assert.equal(computeAgingBucket(daysAgo(6), NOW).agingBucket, "five_days");
  assert.equal(computeAgingBucket(daysAgo(15), NOW).agingBucket, "five_days");
  assert.equal(computeAgingBucket(daysAgo(16), NOW).agingBucket, "fifteen_days");
  assert.equal(computeAgingBucket(daysAgo(30), NOW).agingBucket, "fifteen_days");
  assert.equal(computeAgingBucket(daysAgo(31), NOW).agingBucket, "thirty_days");
  assert.equal(computeAgingBucket(null, NOW).agingBucket, null);
});

test("unsent aging uses claim date and other stages use follow-up date", () => {
  const deals: ZohoDeal[] = [
    {
      id: "1",
      Deal_Name: "Unsent claim",
      Stage: null,
      Claim_Stage: "Unsent",
      claim_date: daysAgo(2),
      Amount: 10,
      claim_total_open_amount_in_usd: 100,
      claim_status_definition: "Open",
      Account_Name: null,
      Parent_Client: { id: "a1" },
      Modified_Time: daysAgo(40),
      Follow_Up_Date: daysAgo(40),
      Created_Time: daysAgo(3),
      Owner: { name: "Owner" },
    },
    {
      id: "2",
      Deal_Name: "Sent claim",
      Stage: null,
      Claim_Stage: "Sent",
      claim_date: daysAgo(1),
      Amount: 20,
      claim_total_open_amount_in_usd: 250,
      claim_status_definition: "Open",
      Account_Name: null,
      Parent_Client: { id: "a1" },
      Modified_Time: daysAgo(1),
      Follow_Up_Date: daysAgo(20),
      Created_Time: daysAgo(20),
      Owner: { name: "Owner" },
    },
  ];
  const owners = new Map([["a1", "Alex Owner"]]);
  const summary = buildSummary(deals, {
    accountNames: owners,
    accountCompanies: new Map([["a1", "Acme Freight"]]),
    lastSyncedAt: null,
    cacheReady: true,
    refreshing: false,
    error: null,
    now: NOW,
  });

  assert.equal(summary.unsent.new, 1);
  assert.equal(summary.unsent.newAmount, 100);
  assert.equal(summary.unsent.under10kAmount, 100);
  assert.equal(summary.unsent.over10kAmount, 0);
  assert.equal(summary.sent.fifteenDays, 1);
  assert.equal(summary.sent.fifteenDaysAmount, 250);
  assert.equal(summary.totalDeals, 2);
});

test("records owned by a TEST parent client are left out of totals", () => {
  const deal: ZohoDeal = {
    id: "9",
    Deal_Name: "Test claim",
    Stage: null,
    Claim_Stage: "Sent",
    claim_date: daysAgo(1),
    Amount: 5,
    claim_total_open_amount_in_usd: 5,
    claim_status_definition: "Open",
    Account_Name: null,
    Parent_Client: { id: "t1" },
    Modified_Time: daysAgo(1),
    Follow_Up_Date: daysAgo(1),
    Created_Time: daysAgo(1),
    Owner: null,
  };
  const summary = buildSummary([deal], {
    accountNames: new Map([["t1", "TEST User"]]),
    accountCompanies: new Map(),
    lastSyncedAt: null,
    cacheReady: true,
    refreshing: false,
    error: null,
    now: NOW,
  });
  assert.equal(summary.totalDeals, 0);
});

test("monthly approvals count deals modified this month", () => {
  const now = new Date(NOW);
  const deal: ZohoDeal = {
    id: "3",
    Deal_Name: "Approved",
    Stage: null,
    Claim_Stage: "Approved",
    claim_date: null,
    Amount: 80,
    claim_total_open_amount_in_usd: 80,
    claim_status_definition: "Open",
    Account_Name: null,
    Parent_Client: null,
    Modified_Time: "2026-10-02T00:00:00.000Z",
    Follow_Up_Date: null,
    Created_Time: null,
    Owner: null,
  };
  const progress = monthlyGoalProgress(
    [deal],
    {
      id: 1,
      month: "2026-10",
      targetCount: 4,
      targetAmount: 100,
      notes: null,
      createdAt: "2026-10-01T00:00:00.000Z",
    },
    now,
  );
  assert.equal(progress.actualCount, 1);
  assert.equal(progress.actualAmount, 80);
  assert.equal(progress.percentCount, 25);
  assert.equal(progress.percentAmount, 80);
});

test("stage totals split claims under $10K from claims of $10K and more", () => {
  const base = {
    Stage: null,
    Claim_Stage: "Sent",
    claim_date: null,
    Amount: null,
    claim_status_definition: "Open",
    Account_Name: null,
    Parent_Client: null,
    Modified_Time: daysAgo(1),
    Follow_Up_Date: daysAgo(1),
    Created_Time: daysAgo(1),
    Owner: null,
  } satisfies Omit<ZohoDeal, "id" | "Deal_Name" | "claim_total_open_amount_in_usd">;
  const deals: ZohoDeal[] = [
    { ...base, id: "low", Deal_Name: "Small", claim_total_open_amount_in_usd: 9_999 },
    { ...base, id: "edge", Deal_Name: "Edge", claim_total_open_amount_in_usd: 10_000 },
    { ...base, id: "high", Deal_Name: "Large", claim_total_open_amount_in_usd: 25_000 },
  ];
  const summary = buildSummary(deals, {
    accountNames: new Map(),
    accountCompanies: new Map(),
    lastSyncedAt: null,
    cacheReady: true,
    refreshing: false,
    error: null,
    now: NOW,
  });
  assert.equal(summary.sent.under10kAmount, 9_999);
  assert.equal(summary.sent.over10kAmount, 35_000);
  assert.equal(summary.sent.under10kCount, 1);
  assert.equal(summary.sent.over10kCount, 2);
  assert.equal(summary.sent.amount, 44_999);
  assert.equal(summary.sent.newSplit.underCount, 1);
  assert.equal(summary.sent.newSplit.overCount, 2);
  assert.equal(summary.sent.newSplit.underAmount, 9_999);
  assert.equal(summary.sent.newSplit.overAmount, 35_000);
});

test("resubmitted claims are counted by how many times they were resubmitted", () => {
  const base = {
    Stage: null,
    Claim_Stage: "Resubmitted",
    claim_date: null,
    Amount: null,
    claim_total_open_amount_in_usd: 100,
    claim_status_definition: "Open",
    Account_Name: null,
    Parent_Client: null,
    Modified_Time: daysAgo(1),
    Follow_Up_Date: daysAgo(1),
    Created_Time: daysAgo(1),
    Owner: null,
  } satisfies Omit<ZohoDeal, "id" | "Deal_Name" | "No_of_Resubmissions">;
  const deals: ZohoDeal[] = [0, 1, 2, 3, 4, 9].map((times) => ({
    ...base,
    id: String(times),
    Deal_Name: `Resubmitted ${times}`,
    No_of_Resubmissions: times,
  }));
  const summary = buildSummary(deals, {
    accountNames: new Map(),
    accountCompanies: new Map(),
    lastSyncedAt: null,
    cacheReady: true,
    refreshing: false,
    error: null,
    now: NOW,
  });
  assert.equal(summary.resubmitted.resubmittedOnce, 2);
  assert.equal(summary.resubmitted.resubmittedOnceSplit.underCount, 2);
  assert.equal(summary.resubmitted.resubmittedOnceSplit.overCount, 0);
  assert.equal(summary.resubmitted.resubmittedTwice, 1);
  assert.equal(summary.resubmitted.resubmittedThreeOrMore, 3);
  assert.equal(summary.resubmitted.resubmittedOnceAmount, 200);
  assert.equal(summary.resubmitted.resubmittedThreeOrMoreAmount, 300);
});

test("resubmission list filter matches the once, twice, and three-or-more rows", () => {
  const deal = (id: string, times: number | null): Deal => ({
    id,
    dealName: id,
    claimStage: "Resubmitted",
    amount: null,
    claimTotalOpenAmountInUsd: 100,
    accountName: null,
    parentClientName: null,
    carrierName: null,
    email: null,
    phone: null,
    modifiedTime: null,
    followUpDate: null,
    createdTime: null,
    claimDate: null,
    ownerName: null,
    noOfResubmissions: times,
    agingDays: 1,
    agingBucket: "new",
  });
  const deals = [deal("a", 1), deal("b", 2), deal("c", 3), deal("d", 9), deal("e", null), deal("f", 0)];
  assert.deepEqual(filterDeals(deals, { claimStage: "Resubmitted", resubmissions: "once" }).map((row) => row.id), ["a", "f"]);
  assert.deepEqual(filterDeals(deals, { claimStage: "Resubmitted", resubmissions: "twice" }).map((row) => row.id), ["b"]);
  assert.deepEqual(filterDeals(deals, { claimStage: "Resubmitted", resubmissions: "three_or_more" }).map((row) => row.id), ["c", "d"]);
});

test("Claim Stage History discovery uses the deal lookup and the Resubmitted stage field", () => {
  const query = discoverHistoryQuery(
    [{ api_name: "Notes" }, { display_label: "Claim Stage History", api_name: "Claim_Stage_History", module: { api_name: "Claim_Stage_History" } }],
    [
      { api_name: "Owner", data_type: "ownerlookup" },
      { api_name: "Claim", data_type: "lookup", lookup: { module: { api_name: "Deals" } } },
      { api_name: "Carrier", data_type: "lookup", lookup: { module: { api_name: "Carriers" } } },
      { api_name: "Claim_Stage", data_type: "picklist", pick_list_values: [{ display_value: "Resubmitted" }] },
    ],
  );
  assert.deepEqual(query, { module: "Claim_Stage_History", stageField: "Claim_Stage", parentField: "Claim" });
  assert.equal(historyDealId({ id: "h1", Claim: { id: "deal-9", name: "C-9" } }), "deal-9");
  const counts = tallyResubmittedHistory([
    { Claim_Stage: "Resubmitted", Claim: { id: "deal-9" } },
    { Claim_Stage: "Resubmitted", Claim: { id: "deal-9" } },
    { Claim_Stage: "Sent", Claim: { id: "deal-9" } },
    { Claim_Stage: "Resubmitted", Deal: { id: "deal-2" } },
  ]);
  assert.equal(counts.get("deal-9"), 2);
  assert.equal(counts.get("deal-2"), 1);
});

test("Claim_Stage_History rows count only Resubmitted stages", () => {
  assert.equal(
    countResubmittedHistory([
      { Claim_Stage: "Sent" },
      { Claim_Stage: "Resubmitted" },
      { Stage: "Resubmitted" },
      { Claim_Stage: "Approved" },
      { Moved_To: { name: "Resubmitted" } },
    ]),
    3,
  );
});

test("resubmitted history pages 200 rows at a time until a short page", () => {
  const first = resubmittedHistoryQuery();
  assert.equal(
    first,
    "SELECT id, Claim_Number FROM Claim_Stage_History WHERE (Claim_Stage = 'Resubmitted' AND Claim_Number.Claim_Stage = 'Resubmitted') ORDER BY id ASC LIMIT 200",
  );
  assert.equal(first.includes("2000"), false);
  const fullPage = Array.from({ length: 200 }, (_, index) => ({ id: String(index + 1).padStart(18, "0") }));
  const cursor = historyCursor(fullPage);
  assert.equal(cursor, fullPage[199]?.id);
  assert.equal(
    resubmittedHistoryQuery(cursor),
    `SELECT id, Claim_Number FROM Claim_Stage_History WHERE ((Claim_Stage = 'Resubmitted' AND Claim_Number.Claim_Stage = 'Resubmitted') AND id > '${cursor}') ORDER BY id ASC LIMIT 200`,
  );
  assert.equal(historyCursor(fullPage.slice(0, 37)), null);
  const counts = tallyClaimNumberHistory([
    { id: "1", Claim_Number: { id: "deal-9", name: "A" } },
    { id: "2", Claim_Number: { id: "deal-9", name: "A" } },
    { id: "3", Claim_Number: { id: "deal-2", name: "B" } },
  ]);
  assert.equal(counts.get("deal-9"), 2);
  assert.equal(counts.get("deal-2"), 1);
});
