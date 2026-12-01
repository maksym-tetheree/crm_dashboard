import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { accountableNames, buildSummary, enrichDeal, historyCursor, isTestDeal, resubmittedHistoryQuery, tallyClaimNumberHistory } from "../src/lib/claims-logic.ts";

const clientId = process.env.ZOHO_APP_ID || process.env.ZOHO_CLIENT_ID || "";
const clientSecret = process.env.ZOHO_APP_KEY || process.env.ZOHO_CLIENT_SECRET || "";
const refreshToken = process.env.ZOHO_APP_GRANT || process.env.ZOHO_REFRESH_TOKEN || "";
const accountsUrl = (process.env.ZOHO_ACCOUNTS_URL || "https://accounts.zoho.com").replace(/\/$/, "");
const defaultApiUrl = (process.env.ZOHO_API_URL || "https://www.zohoapis.com").replace(/\/$/, "");
const outputPath = path.resolve(process.argv[2] || "snapshot.json");
const fields =
  "Deal_Name, Claim_Stage, claim_date, Amount, claim_total_open_amount_in_usd, Account_Name, claim_status_definition, Modified_Time, Created_Time, Owner, Follow_Up_Date, Parent_Client, Carrier";
const stages = ["Unsent", "Sent", "Acknowledged", "Approved", "Pending Close", "Declined", "Resubmitted"];

if (process.argv[2] === "--summary-only") {
  const snapshotFile = path.resolve(process.argv[3] || "site/app/snapshot.json");
  const saved = JSON.parse(await readFile(snapshotFile, "utf8"));
  await writeClaimsBoard(saved.deals, saved.accountNames, saved.accountCompanies, saved.carrierNames, saved.fetchedAt, snapshotFile);
  process.exit(0);
}

if (!clientId || !clientSecret || !refreshToken) {
  console.error("Zoho credentials are missing");
  process.exit(1);
}

let apiDomain = defaultApiUrl;
let accessToken = "";

async function mint() {
  const started = Date.now();
  const response = await fetch(`${accountsUrl}/oauth/v2/token`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "refresh_token",
      client_id: clientId,
      client_secret: clientSecret,
      refresh_token: refreshToken,
    }),
  });
  const body = await response.json();
  console.log(
    `token http=${response.status} expires_in=${body.expires_in ?? ""} api_domain=${body.api_domain ?? ""} has_access_token=${Boolean(body.access_token)} ms=${Date.now() - started}`,
  );
  if (!body.access_token) throw new Error(body.error || "Zoho did not return an access token");
  accessToken = body.access_token;
  if (body.api_domain) apiDomain = String(body.api_domain).replace(/\/$/, "");
}

async function coql(selectQuery) {
  const response = await fetch(`${apiDomain}/crm/v5/coql`, {
    method: "POST",
    headers: {
      Authorization: `Zoho-oauthtoken ${accessToken}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ select_query: selectQuery }),
  });
  const text = await response.text();
  if (response.status === 204 || text === "") return { rows: [], more: false };
  const page = JSON.parse(text);
  if (page.code && page.code !== "SUCCESS") {
    throw new Error(page.message || page.code || `Zoho COQL ${response.status}`);
  }
  if (!Array.isArray(page.data)) throw new Error("Zoho COQL returned an invalid response");
  const more = typeof page.info?.more_records === "boolean" ? page.info.more_records : page.data.length >= 200;
  return { rows: page.data, more };
}

function isOpenClaim(deal) {
  const status = typeof deal.claim_status_definition === "string" ? deal.claim_status_definition.trim().toLowerCase() : "";
  return status === "" || status === "open";
}

async function fetchStage(stage) {
  const records = [];
  let lastId = null;
  let pages = 0;
  for (;;) {
    const where = lastId ? `Claim_Stage = '${stage}' AND id > '${lastId}'` : `Claim_Stage = '${stage}'`;
    const page = await coql(`SELECT ${fields} FROM Deals WHERE ${where} ORDER BY id ASC LIMIT 200`);
    pages += 1;
    if (page.rows.length === 0) break;
    for (const deal of page.rows) {
      if (isOpenClaim(deal)) records.push(deal);
    }
    console.log(`${stage} pages=${pages} open=${records.length}`);
    if (!page.more) break;
    const cursor = page.rows[page.rows.length - 1]?.id;
    if (!cursor || cursor === lastId) throw new Error(`${stage} claims returned an invalid pagination cursor`);
    lastId = cursor;
  }
  return records;
}

async function fetchOpenClaims() {
  const seen = new Set();
  const all = [];
  let nextStage = 0;
  const worker = async () => {
    for (;;) {
      const index = nextStage++;
      if (index >= stages.length) return;
      const records = await fetchStage(stages[index]);
      for (const deal of records) {
        if (seen.has(deal.id)) continue;
        seen.add(deal.id);
        all.push(deal);
      }
    }
  };
  await Promise.all([worker(), worker(), worker()]);
  return all;
}

async function fetchAccounts() {
  const owners = [];
  const companies = [];
  let lastId = null;
  let pages = 0;
  for (;;) {
    const where = lastId ? `id > '${lastId}'` : "id is not null";
    const page = await coql(`SELECT id, Account_Name, Parent_Client_Owner FROM Accounts WHERE ${where} ORDER BY id ASC LIMIT 200`);
    pages += 1;
    if (page.rows.length === 0) break;
    for (const account of page.rows) {
      if (!account.id) continue;
      if (account.Account_Name) companies.push([account.id, account.Account_Name]);
      const owner = account.Parent_Client_Owner;
      const name = typeof owner === "string" ? owner : owner?.name ?? "";
      if (name) owners.push([account.id, name]);
    }
    if (!page.more) break;
    const cursor = page.rows[page.rows.length - 1]?.id;
    if (!cursor || cursor === lastId) throw new Error("Accounts COQL returned an invalid pagination cursor");
    lastId = cursor;
  }
  console.log(`accounts pages=${pages} owners=${owners.length} companies=${companies.length}`);
  return { owners, companies };
}

async function fetchCarriers() {
  const names = [];
  let lastId = null;
  let pages = 0;
  for (;;) {
    const where = lastId ? `id > '${lastId}'` : "id is not null";
    const page = await coql(`SELECT id, Name FROM Carriers WHERE ${where} ORDER BY id ASC LIMIT 200`);
    pages += 1;
    if (page.rows.length === 0) break;
    for (const carrier of page.rows) {
      if (carrier.id && carrier.Name) names.push([carrier.id, carrier.Name]);
    }
    if (!page.more) break;
    const cursor = page.rows[page.rows.length - 1]?.id;
    if (!cursor || cursor === lastId) throw new Error("Carriers COQL returned an invalid pagination cursor");
    lastId = cursor;
  }
  console.log(`carriers pages=${pages} names=${names.length}`);
  return names;
}

async function stampHistory(deals) {
  try {
    const rows = [];
    let lastId = null;
    let pages = 0;
    for (;;) {
      const page = await coql(resubmittedHistoryQuery(lastId, null));
      pages += 1;
      if (page.rows.length === 0) break;
      rows.push(...page.rows);
      const cursor = historyCursor(page.rows);
      console.log(`history pages=${pages} rows=${rows.length}`);
      if (!cursor || cursor === lastId) break;
      lastId = cursor;
    }
    const counts = tallyClaimNumberHistory(rows);
    let stamped = 0;
    for (const deal of deals) {
      if ((deal.Claim_Stage ?? deal.Stage) !== "Resubmitted") continue;
      deal.No_of_Resubmissions = counts.get(deal.id) ?? 0;
      stamped += 1;
    }
    console.log(`history stamped=${stamped}`);
  } catch (error) {
    console.log(`history skipped=${error instanceof Error ? error.message : "failed"}`);
  }
}

function logTotals(deals, owners, companies) {
  const ownerMap = new Map(owners);
  const companyMap = new Map(companies);
  const visible = deals.filter((deal) => !isTestDeal(deal, ownerMap, companyMap));
  let openAmount = 0;
  for (const stage of stages) {
    const rows = visible.filter((deal) => (deal.Claim_Stage ?? deal.Stage) === stage);
    const amount = rows.reduce((sum, deal) => sum + (Number(deal.claim_total_open_amount_in_usd) || 0), 0);
    console.log(`${stage} count=${rows.length} amount=${Math.round(amount)}`);
    if (stage !== "Declined") openAmount += amount;
  }
  console.log(
    `open_claims=${visible.length} open_amount_excluding_declined=${Math.round(openAmount)} test_excluded=${deals.length - visible.length}`,
  );
}

await mint();
const [deals, accounts, carriers] = await Promise.all([fetchOpenClaims(), fetchAccounts(), fetchCarriers()]);
if (deals.length === 0) throw new Error("Zoho returned no open claims");
await stampHistory(deals);
logTotals(deals, accounts.owners, accounts.companies);
const snapshot = {
  version: 1,
  deals,
  accountNames: accounts.owners,
  accountCompanies: accounts.companies,
  carrierNames: carriers,
  fetchedAt: Date.now(),
};
function claimsBoard(deals, owners, companies, fetchedAt) {
  const ownerMap = new Map(owners);
  const companyMap = new Map(companies);
  const options = {
    accountNames: ownerMap,
    accountCompanies: companyMap,
    lastSyncedAt: new Date(fetchedAt).toISOString(),
    cacheReady: true,
    refreshing: false,
    error: null,
    now: fetchedAt,
  };
  const names = accountableNames(deals, ownerMap);
  const byAccountable = {};
  for (const name of names) byAccountable[name] = buildSummary(deals, { ...options, accountable: name });
  const start = new Date(fetchedAt);
  const startOfMonth = new Date(start.getFullYear(), start.getMonth(), 1);
  let count = 0;
  let amount = 0;
  for (const deal of deals) {
    if (isTestDeal(deal, ownerMap, companyMap)) continue;
    if ((deal.Claim_Stage ?? deal.Stage) !== "Approved" || !deal.Modified_Time) continue;
    if (new Date(deal.Modified_Time) < startOfMonth) continue;
    count += 1;
    amount += Number(deal.Amount) || 0;
  }
  return {
    version: 1,
    fetchedAt,
    accountables: names,
    all: buildSummary(deals, options),
    byAccountable,
    approvedThisMonth: { count, amount },
  };
}

async function writeClaimsBoard(deals, owners, companies, carriers, fetchedAt, snapshotFile) {
  const board = claimsBoard(deals, owners, companies, fetchedAt);
  const summaryPath = path.join(path.dirname(snapshotFile), "summary.json");
  const body = JSON.stringify(board);
  await mkdir(path.dirname(summaryPath), { recursive: true });
  await writeFile(summaryPath, body);
  console.log(`summary bytes=${Buffer.byteLength(body)} accountables=${board.accountables.length} path=${summaryPath}`);

  const ownerMap = new Map(owners);
  const companyMap = new Map(companies);
  const carrierMap = new Map(carriers);
  const lists = [];
  for (const deal of deals) {
    if (isTestDeal(deal, ownerMap, companyMap)) continue;
    const row = enrichDeal(deal, ownerMap, companyMap, carrierMap, fetchedAt);
    lists.push([
      row.id,
      row.dealName,
      row.claimStage,
      row.claimTotalOpenAmountInUsd,
      row.accountName,
      row.parentClientName,
      row.carrierName,
      row.claimDate,
      row.followUpDate,
      row.createdTime,
      row.agingBucket,
      row.noOfResubmissions,
      row.email,
    ]);
  }
  const listsPath = path.join(path.dirname(snapshotFile), "lists.json");
  const listsBody = JSON.stringify({ version: 1, fetchedAt, rows: lists });
  await writeFile(listsPath, listsBody);
  console.log(`lists bytes=${Buffer.byteLength(listsBody)} rows=${lists.length} path=${listsPath}`);
}

await mkdir(path.dirname(outputPath), { recursive: true });
await writeFile(outputPath, JSON.stringify(snapshot));
console.log(`wrote bytes=${Buffer.byteLength(JSON.stringify(snapshot))} path=${outputPath}`);
await writeClaimsBoard(deals, accounts.owners, accounts.companies, carriers, snapshot.fetchedAt, outputPath);
