import assert from "node:assert/strict";
import { test } from "node:test";
import { COGS_COLUMNS } from "../microm/constants";
import { fetchMicromMerchOneOrders } from "../microm/merchone-adapter";
import {
  MERCHONE_EXTRA_HEADERS,
  planMerchOneImport,
} from "../microm/merchone-sheet";

const header = [...COGS_COLUMNS, ...MERCHONE_EXTRA_HEADERS];
const row = (id: string, ref = "#TM1023DE"): (string | number)[] => [
  id,
  "",
  ref,
  "2026-10-15",
  "2026-10",
  "Fulfilled",
  "EUR",
  4.15,
  3.99,
  "",
  "",
  "MerchOne API v1",
  "No approved FX",
  9.69,
  "DE",
];

test("MerchOne import is idempotent, normalizes old IDs and preserves PGPrint", () => {
  const pg = [
    "pg-id",
    "",
    "",
    46269,
    46266,
    "fulfilled",
    "USD",
    17,
    5.4,
    25.9,
    25.9,
    "PGPrint API",
    "note",
    "",
    "DE",
  ];
  const old = row("PP080953859", "");
  const incoming = [row("PPO80953859", ""), row("PPO96042231")];
  const first = planMerchOneImport([header, old, pg], incoming);
  assert.equal(first.updated, 1);
  assert.equal(first.added, 1);
  assert.deepEqual(first.finalRows[2], pg);
  const second = planMerchOneImport(first.finalRows, incoming);
  assert.equal(second.changes.length, 0);
  assert.equal(second.skipped, 2);
  assert.equal(second.finalRows[1][2], "");
  assert.equal(second.finalRows[1][9], "");
  assert.equal(second.finalRows[1][13], 9.69);
});

test("MerchOne refuses duplicate supplier IDs and changed headers", () => {
  assert.throws(
    () =>
      planMerchOneImport([header, row("PPO80953859"), row("PP080953859")], []),
    /Duplicate/,
  );
  assert.throws(
    () =>
      planMerchOneImport([header], [row("PPO80953859"), row("PPO80953859")]),
    /duplicate/,
  );
  assert.throws(() => planMerchOneImport([["wrong"]], []), /headers/);
});

test("MerchOne matches Shopify references and verified replacement orders", async () => {
  const previousFetch = globalThis.fetch;
  const names = [
    "MICROM_MERCHONE_API_USER",
    "MICROM_MERCHONE_API_KEY",
    "MICROM_SHOPIFY_STORE_DOMAIN",
    "MICROM_SHOPIFY_ACCESS_TOKEN",
  ];
  const previous = names.map((name) => process.env[name]);
  for (const name of names)
    process.env[name] = name.includes("DOMAIN")
      ? "microm.myshopify.com"
      : "fixture";
  const methods: string[] = [];
  let revision = false;
  let originalCancelled = true;
  let combined = false;
  let completeCombinedItems = true;
  let numberedReference = false;
  let supplierId = "PPO96042231";
  let isTestOrder = false;
  globalThis.fetch = async (input, init) => {
    assert.ok(!init?.method || init.method === "GET");
    methods.push(String(input));
    const url = String(input);
    if (url.includes("myshopify.com"))
      return Response.json({
        orders: [
          { id: 123, name: "#TM1023DE" },
          { id: 124, name: "#TM1024DE" },
          {
            id: 125,
            name: "#TM1103DE",
            fulfillments: [{ tracking_numbers: ["TRACKING-125"] }],
          },
        ],
      });
    if (url.endsWith("/orders"))
      return Response.json({
        data: [{ order_id: supplierId, country: "DE" }],
        links: { next: "https://api.merchone.com/api/v1/orders?page=2" },
      });
    if (url.includes("page=2"))
      return Response.json({
        data: [
          {
            order_id: "PPO80953859",
            country: "DE",
            external_id: revision ? "TM1023DE" : null,
            status: originalCancelled ? "Cancelled" : "Fulfilled",
          },
        ],
        links: { next: null },
      });
    const id = url.split("/").at(-1);
    return Response.json({
      data: {
        order_id: id,
        is_test: id === supplierId && isTestOrder,
        packages: id === "PPO65251440"
          ? [{ last_mile_tracking_number: "TRACKING-125" }]
          : [{ tracking_number: "OTHER" }],
        external_id:
          numberedReference && id === supplierId
            ? "TM1103DE-2"
            : combined && id === "PPO96042231"
            ? "TM1023DE-TM1024DE"
            : id === "PPO96042231"
            ? (revision ? "TM1023DE-v2" : "TM1023DE")
            : (revision ? "TM1023DE" : null),
        items: completeCombinedItems
          ? [{ external_id: "TM1023DE-1" }, { external_id: "TM1024DE-1" }]
          : [{ external_id: "TM1023DE-1" }],
        status: "Fulfilled",
        created_at: "2026-10-15T03:00:00Z",
        sub_total: { amount: 4.15, currency: "EUR" },
        shipping_total: { amount: 3.99, currency: "EUR" },
        total_amount: { amount: 9.69, currency: "EUR" },
      },
    });
  };
  try {
    const result = await fetchMicromMerchOneOrders([
      { id: "123", name: "TM1023DE" },
    ]);
    assert.equal(result.ordersFetched, 2);
    assert.equal(result.matched, 1);
    assert.equal(result.unmapped, 1);
    assert.equal(result.rows[0][2], "#TM1023DE");
    assert.equal(result.rows[1][2], "");
    assert.equal(result.rows[0][9], "");
    assert.equal(methods.length, 5);
    await assert.rejects(
      fetchMicromMerchOneOrders([{ id: "456", name: "TM1023DE" }]),
      /Shopify reference is missing or ambiguous/,
    );
    revision = true;
    const replacement = await fetchMicromMerchOneOrders();
    assert.equal(replacement.rows[0][2], "#TM1023DE");
    originalCancelled = false;
    await assert.rejects(
      fetchMicromMerchOneOrders(),
      /Shopify reference is missing or ambiguous/,
    );
    revision = false;
    combined = true;
    const shipment = await fetchMicromMerchOneOrders();
    assert.equal(shipment.matched, 1);
    const shipmentRows = shipment.rows.filter((row) => row[0] === "PPO96042231");
    assert.equal(shipmentRows.length, 1);
    assert.equal(shipmentRows[0][2], "#TM1023DE, #TM1024DE");
    assert.equal(shipmentRows[0][13], 9.69);
    assert.equal(planMerchOneImport([header], shipmentRows).added, 1);
    completeCombinedItems = false;
    await assert.rejects(
      fetchMicromMerchOneOrders(),
      /Shopify reference is missing or ambiguous/,
    );
    combined = false;
    numberedReference = true;
    supplierId = "PPO65251440";
    const verifiedShipment = await fetchMicromMerchOneOrders();
    assert.equal(verifiedShipment.rows[0][2], "#TM1103DE");
    supplierId = "PPO96042231";
    await assert.rejects(
      fetchMicromMerchOneOrders(),
      /Shopify reference is missing or ambiguous/,
    );
    supplierId = "PPO22900553T";
    isTestOrder = true;
    const withoutTestOrder = await fetchMicromMerchOneOrders();
    assert.equal(withoutTestOrder.testOrdersSkipped, 1);
    assert.equal(withoutTestOrder.unmapped, 1);
    assert.ok(withoutTestOrder.rows.every((row) => row[0] !== supplierId));
    isTestOrder = false;
    await assert.rejects(
      fetchMicromMerchOneOrders(),
      /PPO22900553T.*supplier ID/,
    );
  } finally {
    globalThis.fetch = previousFetch;
    names.forEach((name, i) => {
      if (previous[i] === undefined) delete process.env[name];
      else process.env[name] = previous[i];
    });
  }
});

test("MerchOne preserves approved USD/formulas when EUR amount is unchanged", () => {
  const original = row("PPO96042231");
  original[9] = "=N2*1.1";
  original[10] = 10.66;
  const plan = planMerchOneImport([header, original], [row("PPO96042231")]);
  assert.equal(plan.changes.length, 0);
  assert.equal(plan.finalRows[1][9], "=N2*1.1");
  const changed = row("PPO96042231");
  changed[13] = 12;
  const update = planMerchOneImport([header, original], [changed]);
  assert.equal(update.finalRows[1][9], "");
});
