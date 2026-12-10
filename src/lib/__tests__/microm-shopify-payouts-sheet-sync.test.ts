import assert from "node:assert/strict";
import { test } from "node:test";
import {
  type BalanceTransaction,
  buildPayoutRow,
  mergePayoutRows,
  monthsBetween,
  PAYOUT_HEADERS,
  syncMicromShopifyPayoutsToSheet,
} from "../microm/shopify-payouts-sheet-sync";

process.env.MICROM_SHOPIFY_STORE_DOMAIN = "microm-test.myshopify.com";
process.env.MICROM_SHOPIFY_ACCESS_TOKEN = "shpat_test";

const SHEET_ID = "sheet-test";

function tx(partial: Partial<BalanceTransaction>): BalanceTransaction {
  return {
    id: 1,
    type: "charge",
    test: false,
    payout_id: null,
    currency: "USD",
    amount: "10.00",
    fee: "0.59",
    net: "9.41",
    source_id: 555,
    source_type: "charge",
    source_order_id: 777,
    processed_at: "2026-10-31T18:30:00+01:00",
    adjustment_reason: null,
    ...partial,
  };
}

test("buildPayoutRow: 17 cột, giờ GMT+7, số giữ dấu, ID dạng chữ", () => {
  const row = buildPayoutRow(tx({}));
  assert.ok(row);
  assert.equal(row.length, 17);
  assert.equal(PAYOUT_HEADERS.length, 17);
  // 2026-10-31T17:30Z → 2026-11-01 00:30 GMT+7 → tháng 11
  assert.deepEqual(row, [
    "2026-11",
    "",
    "1",
    "",
    "charge",
    "USD",
    10,
    0.59,
    9.41,
    "2026-10-31T17:30:00.000Z",
    "2026-11-01T00:30:00.000+07:00",
    "2026-11-01T00:30:00.000+07:00",
    "",
    "555",
    "777",
    row[15],
    9.41,
  ]);
});

test("buildPayoutRow: payout/adjustment → balance_transaction, pending = 0 khi có payout_id, bỏ test", () => {
  const payout = buildPayoutRow(
    tx({
      type: "payout",
      source_type: "payout",
      payout_id: 99,
      amount: "-34.56",
      fee: "0",
      net: "-34.56",
      currency: "EUR",
    }),
  );
  assert.equal(payout?.[4], "balance_transaction");
  assert.equal(payout?.[3], "99");
  assert.equal(payout?.[16], 0);
  assert.equal(payout?.[6], -34.56);
  const adjustment = buildPayoutRow(
    tx({
      type: "adjustment",
      source_type: "adjustment",
      adjustment_reason: "reserve",
    }),
  );
  assert.equal(adjustment?.[4], "balance_transaction");
  assert.equal(adjustment?.[12], "reserve");
  assert.equal(
    buildPayoutRow(tx({ source_type: null, type: "refund" }))?.[4],
    "refund",
  );
  assert.equal(buildPayoutRow(tx({ test: true })), null);
});

test("monthsBetween", () => {
  assert.deepEqual(monthsBetween("2026-11", "2027-01"), [
    "2026-11",
    "2026-12",
    "2027-01",
  ]);
  assert.throws(() => monthsBetween("2026-12", "2026-10"));
});

test("mergePayoutRows: thay tháng chọn + trùng ID, giữ tháng khác, đánh lại Source row", () => {
  const keep = buildPayoutRow(
    tx({ id: 10, processed_at: "2026-09-15T00:00:00Z" }),
  ) as unknown[];
  const oldOct = buildPayoutRow(
    tx({ id: 11, processed_at: "2026-10-05T00:00:00Z" }),
  ) as unknown[];
  const dupOtherMonth = buildPayoutRow(
    tx({ id: 12, processed_at: "2026-09-20T00:00:00Z" }),
  ) as unknown[];
  const incoming = [
    buildPayoutRow(tx({ id: 21, processed_at: "2026-10-02T00:00:00Z" })),
    buildPayoutRow(
      tx({ id: 12, processed_at: "2026-10-01T00:00:00Z", payout_id: 5 }),
    ),
  ].filter((row) => row !== null);
  const result = mergePayoutRows([oldOct, keep, dupOtherMonth], incoming, [
    "2026-10",
  ]);
  assert.equal(result.replacedRows, 2);
  assert.equal(result.keptRows, 1);
  assert.deepEqual(
    result.rows.map((row) => [row[1], row[2]]),
    [
      [2, "10"],
      [3, "12"],
      [4, "21"],
    ],
  );
});

type Call = { url: string; method: string; body?: unknown };

function createSheetMock(initial?: unknown[][]) {
  // State of tab Payouts: null = tab not existing yet. Index 0 = header row.
  let grid: unknown[][] | null = initial ?? null;
  const calls: Call[] = [];
  const base = `https://sheets.googleapis.com/v4/spreadsheets/${SHEET_ID}`;
  const json = (body: unknown) =>
    new Response(JSON.stringify(body), { status: 200 });
  const googleRequest = async (
    _token: string,
    url: string,
    init?: RequestInit,
  ) => {
    const method = init?.method || "GET";
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    calls.push({ url, method, body });
    assert.ok(url.startsWith(base), `unexpected URL ${url}`);
    const rest = decodeURIComponent(url.slice(base.length));
    if (rest.startsWith("?fields=")) {
      const sheets = [{ properties: { sheetId: 1, title: "PL" } }];
      if (grid) sheets.push({ properties: { sheetId: 42, title: "Payouts" } });
      return json({
        spreadsheetUrl: `https://docs.google.com/spreadsheets/d/${SHEET_ID}/edit`,
        sheets,
      });
    }
    if (rest === ":batchUpdate") {
      const add = body.requests.find(
        (request: Record<string, unknown>) => request.addSheet,
      );
      if (add) {
        grid = [];
        return json({
          replies: [{ addSheet: { properties: { sheetId: 42 } } }],
        });
      }
      for (const request of body.requests) {
        const sheetId =
          request.updateSheetProperties?.properties.sheetId ??
          request.repeatCell?.range.sheetId;
        assert.equal(sheetId, 42, "định dạng chỉ được đụng tab Payouts");
      }
      return json({});
    }
    if (rest === "/values:batchUpdate") {
      assert.equal(body.valueInputOption, "RAW");
      const { range, values } = body.data[0];
      assert.match(range, /^'Payouts'!A1:Q\d+$/);
      grid = grid ?? [];
      values.forEach((row: unknown[], index: number) => {
        (grid as unknown[][])[index] = row;
      });
      return json({});
    }
    const clear = rest.match(/^\/values\/'Payouts'!A(\d+):Q(\d+):clear$/);
    if (clear) {
      grid = (grid as unknown[][]).slice(0, Number(clear[1]) - 1);
      return json({});
    }
    if (rest.startsWith("/values/'Payouts'!A1:Q1?"))
      return json({ values: grid?.slice(0, 1) });
    if (rest.startsWith("/values/'Payouts'!A2:Q?"))
      return json({ values: grid?.slice(1) });
    throw new Error(`unhandled ${method} ${rest}`);
  };
  return { googleRequest, calls, getGrid: () => grid };
}

function createShopifyMock(transactions: BalanceTransaction[]) {
  const urls: string[] = [];
  const shopifyFetch = (async (input: string | URL | Request) => {
    const url = String(input);
    urls.push(url);
    const page = url.includes("page_info=2") ? 2 : 1;
    const slice = page === 1 ? transactions.slice(0, 2) : transactions.slice(2);
    const headers: Record<string, string> = {};
    if (page === 1 && transactions.length > 2)
      headers.link = `<https://microm-test.myshopify.com/admin/api/2026-07/shopify_payments/balance/transactions.json?limit=250&page_info=2>; rel="next"`;
    return new Response(JSON.stringify({ transactions: slice }), {
      status: 200,
      headers,
    });
  }) as typeof fetch;
  return { shopifyFetch, urls };
}

const shopifyData: BalanceTransaction[] = [
  tx({
    id: 105,
    type: "payout",
    source_type: "payout",
    payout_id: 900,
    amount: "-20",
    fee: "0",
    net: "-20",
    processed_at: "2026-11-10T08:00:00+01:00",
  }),
  tx({ id: 104, processed_at: "2026-11-02T10:00:00Z" }),
  tx({ id: 103, processed_at: "2026-10-20T10:00:00Z", payout_id: 900 }),
  tx({ id: 102, test: true, processed_at: "2026-10-15T10:00:00Z" }),
  tx({ id: 101, processed_at: "2026-09-29T10:00:00Z", payout_id: 800 }),
];

test("sync: tạo tab, ghi 17 cột, bấm lại không nhân đôi, giữ tháng khác", async () => {
  const sheet = createSheetMock();
  const shopify = createShopifyMock(shopifyData);
  const context = {
    getAccessToken: async () => "token",
    googleRequest: sheet.googleRequest,
    shopifyFetch: shopify.shopifyFetch,
    spreadsheetId: SHEET_ID,
  };

  // Lần 1: chỉ tháng 09 → tạo tab.
  const first = await syncMicromShopifyPayoutsToSheet(["2026-09"], {}, context);
  assert.equal(first.sheetCreated, true);
  assert.equal(first.rowsWritten, 1);

  // Lần 2: 10 → 11.
  const second = await syncMicromShopifyPayoutsToSheet(
    ["2026-10", "2026-11"],
    {},
    context,
  );
  assert.equal(second.rowsWritten, 3);
  assert.equal(second.skippedTestRows, 1);
  assert.deepEqual(second.countsByMonth, { "2026-10": 1, "2026-11": 2 });
  const afterSecond = structuredClone(sheet.getGrid());
  assert.equal(afterSecond?.length, 5);
  assert.deepEqual(afterSecond?.[0], [...PAYOUT_HEADERS]);
  for (const row of afterSecond ?? []) assert.equal(row.length, 17);
  assert.deepEqual(
    afterSecond?.slice(1).map((row) => [row[0], row[1], row[2], row[4]]),
    [
      ["2026-09", 2, "101", "charge"],
      ["2026-10", 3, "103", "charge"],
      ["2026-11", 4, "104", "charge"],
      ["2026-11", 5, "105", "balance_transaction"],
    ],
  );

  // Lần 3: bấm lại y hệt → không nhân đôi, kết quả giống hệt.
  const third = await syncMicromShopifyPayoutsToSheet(
    ["2026-10", "2026-11"],
    {},
    context,
  );
  assert.equal(third.replacedRows, 3);
  assert.equal(third.keptRows, 1);
  assert.deepEqual(sheet.getGrid(), afterSecond);

  // Mọi lời gọi ghi chỉ nhắm tab Payouts.
  for (const call of sheet.calls.filter((c) => c.method === "POST")) {
    const text = JSON.stringify(call.body) + decodeURIComponent(call.url);
    assert.ok(!text.includes("'PL'"));
  }
});

test("sync: dryRun không gọi lệnh ghi nào", async () => {
  const sheet = createSheetMock();
  const shopify = createShopifyMock(shopifyData);
  const result = await syncMicromShopifyPayoutsToSheet(
    ["2026-11"],
    { dryRun: true },
    {
      getAccessToken: async () => "token",
      googleRequest: sheet.googleRequest,
      shopifyFetch: shopify.shopifyFetch,
      spreadsheetId: SHEET_ID,
    },
  );
  assert.equal(result.rowsWritten, 2);
  assert.equal(result.sheetCreated, false);
  assert.equal(sheet.calls.filter((call) => call.method !== "GET").length, 0);
  assert.equal(sheet.getGrid(), null);
});

test("sync: từ chối ghi khi tiêu đề tab Payouts không khớp", async () => {
  const sheet = createSheetMock([["Ngày", "Khác"]]);
  const shopify = createShopifyMock(shopifyData);
  await assert.rejects(
    syncMicromShopifyPayoutsToSheet(
      ["2026-11"],
      {},
      {
        getAccessToken: async () => "token",
        googleRequest: sheet.googleRequest,
        shopifyFetch: shopify.shopifyFetch,
        spreadsheetId: SHEET_ID,
      },
    ),
    /không khớp/,
  );
  assert.equal(sheet.calls.filter((call) => call.method !== "GET").length, 0);
});
