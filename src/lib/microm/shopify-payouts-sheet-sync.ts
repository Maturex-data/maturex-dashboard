import { MICROM_SPREADSHEET_ID } from "@/lib/microm/constants";

/**
 * Đồng bộ thủ công giao dịch Shopify Payments (balance transactions) của Microm
 * vào tab `Payouts` của file Microm_PL. Bố cục 17 cột giống tab Payouts của
 * The Deerly. Chạy lại không nhân đôi: thay toàn bộ dòng của các tháng được chọn
 * và các dòng trùng Balance transaction ID, giữ nguyên các tháng khác.
 */

export const PAYOUTS_SHEET_NAME = "Payouts";
export const PAYOUTS_SOURCE_LABEL =
  process.env.MICROM_PAYOUTS_SOURCE_LABEL?.trim() ||
  "shopify-api / shopify_payments/balance/transactions";
const SHOPIFY_API_VERSION = process.env.SHOPIFY_API_VERSION || "2026-07";
const PAGE_SIZE = 250;
const MAX_PAGES = 400;
const VIETNAM_OFFSET_MS = 7 * 60 * 60 * 1000;
const HEADER_BACKGROUND = { red: 16 / 255, green: 32 / 255, blue: 94 / 255 }; // #10205E

export const PAYOUT_HEADERS = [
  "Month local",
  "Source row",
  "Balance transaction ID",
  "Payout ID",
  "Type",
  "Currency",
  "Gross",
  "Fee",
  "Net",
  "Processed UTC",
  "Processed GMT+7",
  "Processed Vietnam",
  "Reason",
  "Source ID",
  "Order ID",
  "Source",
  "Pending amount",
] as const;

const COLUMN_COUNT = PAYOUT_HEADERS.length; // 17
const LAST_COLUMN = "Q";
const COL = {
  month: 0,
  sourceRow: 1,
  id: 2,
  processedUtc: 9,
} as const;

type JsonRecord = Record<string, unknown>;
export type PayoutCell = string | number;
export type PayoutRow = PayoutCell[];

export type BalanceTransaction = JsonRecord & {
  id?: string | number;
  type?: string | null;
  test?: boolean | null;
  payout_id?: string | number | null;
  currency?: string | null;
  amount?: string | number | null;
  fee?: string | number | null;
  net?: string | number | null;
  source_id?: string | number | null;
  source_type?: string | null;
  source_order_id?: string | number | null;
  processed_at?: string | null;
  adjustment_reason?: string | null;
};

export type GoogleRequest = (
  accessToken: string,
  path: string,
  init?: RequestInit,
) => Promise<Response>;

export type MicromPayoutSyncContext = {
  getAccessToken?: () => Promise<string>;
  googleRequest?: GoogleRequest;
  shopifyFetch?: typeof fetch;
  spreadsheetId?: string;
};

export type MicromPayoutSyncResult = {
  months: string[];
  dryRun: boolean;
  sheetCreated: boolean;
  rowsWritten: number;
  replacedRows: number;
  keptRows: number;
  totalRows: number;
  skippedTestRows: number;
  countsByMonth: Record<string, number>;
  spreadsheetUrl: string;
};

const MONTH_PATTERN = /^\d{4}-(0[1-9]|1[0-2])$/;

function stringValue(value: unknown): string {
  return value === null || value === undefined ? "" : String(value);
}

function numberValue(value: unknown): number | "" {
  if (value === null || value === undefined || value === "") return "";
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : "";
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

export function normalizeMonths(input: unknown): string[] {
  if (!Array.isArray(input) || input.length === 0)
    throw new Error("Vui lòng chọn ít nhất một tháng.");
  const months = [...new Set(input.map((value) => String(value)))].sort();
  if (months.length > 24) throw new Error("Chỉ đồng bộ tối đa 24 tháng/lần.");
  for (const month of months)
    if (!MONTH_PATTERN.test(month))
      throw new Error(`Tháng không hợp lệ: ${month}.`);
  return months;
}

export function monthsBetween(from: string, to: string): string[] {
  if (!MONTH_PATTERN.test(from) || !MONTH_PATTERN.test(to))
    throw new Error("Vui lòng chọn tháng hợp lệ.");
  if (from > to) throw new Error("Tháng bắt đầu phải trước tháng kết thúc.");
  const months: string[] = [];
  let [year, month] = from.split("-").map(Number);
  while (months.length <= 24) {
    const value = `${year}-${String(month).padStart(2, "0")}`;
    months.push(value);
    if (value === to) return months;
    month += 1;
    if (month > 12) {
      month = 1;
      year += 1;
    }
  }
  throw new Error("Chỉ đồng bộ tối đa 24 tháng/lần.");
}

/** `2026-10-01T03:04:05.000Z` */
export function formatProcessedUtc(date: Date): string {
  return date.toISOString();
}

/** `2026-10-01T10:04:05.000+07:00` */
export function formatProcessedVietnam(date: Date): string {
  return new Date(date.getTime() + VIETNAM_OFFSET_MS)
    .toISOString()
    .replace("Z", "+07:00");
}

export function monthLocal(date: Date): string {
  return formatProcessedVietnam(date).slice(0, 7);
}

export function payoutRowType(transaction: BalanceTransaction): string {
  const sourceType = stringValue(transaction.source_type);
  if (!sourceType) return stringValue(transaction.type);
  if (sourceType === "adjustment" || sourceType === "payout")
    return "balance_transaction";
  return sourceType;
}

/** Dòng chưa có Source row (được đánh số khi ghép vào tab). */
export function buildPayoutRow(
  transaction: BalanceTransaction,
  sourceLabel = PAYOUTS_SOURCE_LABEL,
): PayoutRow | null {
  if (transaction.test === true) return null;
  const processed = new Date(stringValue(transaction.processed_at));
  if (Number.isNaN(processed.getTime())) return null;
  const vietnam = formatProcessedVietnam(processed);
  const payoutId = stringValue(transaction.payout_id);
  const net = numberValue(transaction.net);
  return [
    vietnam.slice(0, 7),
    "",
    stringValue(transaction.id),
    payoutId,
    payoutRowType(transaction),
    stringValue(transaction.currency),
    numberValue(transaction.amount),
    numberValue(transaction.fee),
    net,
    formatProcessedUtc(processed),
    vietnam,
    vietnam,
    stringValue(transaction.adjustment_reason),
    stringValue(transaction.source_id),
    stringValue(transaction.source_order_id),
    sourceLabel,
    payoutId ? 0 : net === "" ? "" : round2(net),
  ];
}

function normalizeExistingRow(row: unknown[]): PayoutRow {
  const normalized: PayoutRow = [];
  for (let index = 0; index < COLUMN_COUNT; index += 1) {
    const value = row[index];
    normalized.push(
      typeof value === "number"
        ? value
        : value === null || value === undefined
          ? ""
          : String(value),
    );
  }
  return normalized;
}

/**
 * Ghép dòng mới với dòng đang có: bỏ dòng cũ thuộc các tháng chọn hoặc trùng ID,
 * sắp theo Processed UTC tăng dần và đánh lại Source row (= số dòng trên tab).
 */
export function mergePayoutRows(
  existing: unknown[][],
  incoming: PayoutRow[],
  months: string[],
): { rows: PayoutRow[]; replacedRows: number; keptRows: number } {
  const monthSet = new Set(months);
  const incomingById = new Map<string, PayoutRow>();
  for (const row of incoming) incomingById.set(String(row[COL.id]), row);
  const kept: PayoutRow[] = [];
  let replacedRows = 0;
  const seenExisting = new Set<string>();
  for (const raw of existing) {
    const row = normalizeExistingRow(raw);
    if (row.every((cell) => cell === "")) continue;
    const id = String(row[COL.id]);
    if (
      monthSet.has(String(row[COL.month])) ||
      (id && incomingById.has(id)) ||
      (id && seenExisting.has(id))
    ) {
      replacedRows += 1;
      continue;
    }
    if (id) seenExisting.add(id);
    kept.push(row);
  }
  const rows = [...kept, ...incomingById.values()]
    .map((row, index) => ({ row, index }))
    .sort((a, b) => {
      const left = String(a.row[COL.processedUtc]);
      const right = String(b.row[COL.processedUtc]);
      if (left !== right) return left < right ? -1 : 1;
      const leftId = String(a.row[COL.id]);
      const rightId = String(b.row[COL.id]);
      if (leftId !== rightId)
        return leftId.length - rightId.length || (leftId < rightId ? -1 : 1);
      return a.index - b.index;
    })
    .map(({ row }, index) => {
      const copy = [...row];
      copy[COL.sourceRow] = index + 2;
      return copy;
    });
  return { rows, replacedRows, keptRows: kept.length };
}

function shopifyBase(): { url: string; token: string } {
  const domain = process.env.MICROM_SHOPIFY_STORE_DOMAIN?.trim()
    .replace(/^https?:\/\//, "")
    .replace(/\/$/, "");
  const token = process.env.MICROM_SHOPIFY_ACCESS_TOKEN?.trim();
  if (!domain || !token)
    throw new Error(
      "Thiếu MICROM_SHOPIFY_STORE_DOMAIN hoặc MICROM_SHOPIFY_ACCESS_TOKEN.",
    );
  return {
    url: `https://${domain}/admin/api/${SHOPIFY_API_VERSION}/shopify_payments/balance/transactions.json?limit=${PAGE_SIZE}`,
    token,
  };
}

function nextPageUrl(response: Response): string | null {
  return (
    response.headers.get("link")?.match(/<([^>]+)>;\s*rel="next"/)?.[1] || null
  );
}

/**
 * Lấy toàn bộ balance transactions (mới → cũ), dừng sớm khi cả trang đã cũ hơn
 * đầu tháng sớm nhất được chọn.
 */
export async function fetchMicromBalanceTransactions(
  months: string[],
  shopifyFetch: typeof fetch = fetch,
): Promise<BalanceTransaction[]> {
  const { url, token } = shopifyBase();
  const origin = new URL(url).origin;
  const earliest = new Date(`${months[0]}-01T00:00:00+07:00`).getTime();
  const transactions: BalanceTransaction[] = [];
  let next: string | null = url;
  let pages = 0;
  while (next) {
    if (new URL(next).origin !== origin)
      throw new Error("Phân trang Shopify không hợp lệ.");
    pages += 1;
    if (pages > MAX_PAGES)
      throw new Error("Shopify trả quá nhiều trang giao dịch.");
    let response: Response | null = null;
    for (let attempt = 0; attempt < 3; attempt += 1) {
      response = await shopifyFetch(next, {
        headers: { "X-Shopify-Access-Token": token },
        cache: "no-store",
        signal: AbortSignal.timeout(30_000),
      });
      if (response.status !== 429 || attempt === 2) break;
      const retryAfter = Number(response.headers.get("retry-after")) || 2;
      await new Promise((resolve) => setTimeout(resolve, retryAfter * 1000));
    }
    if (!response?.ok)
      throw new Error(
        `Shopify Payments API lỗi ${response?.status ?? "không phản hồi"}.`,
      );
    const payload = (await response.json()) as {
      transactions?: BalanceTransaction[];
    };
    const page = Array.isArray(payload.transactions)
      ? payload.transactions
      : [];
    transactions.push(...page);
    const allOlder =
      page.length > 0 &&
      page.every(
        (item) => new Date(stringValue(item.processed_at)).getTime() < earliest,
      );
    next = allOlder ? null : nextPageUrl(response);
  }
  return transactions;
}

async function defaultGoogleRequest(
  accessToken: string,
  path: string,
  init?: RequestInit,
): Promise<Response> {
  const response = await fetch(path, {
    ...init,
    headers: {
      Authorization: `Bearer ${accessToken}`,
      "Content-Type": "application/json",
      ...init?.headers,
    },
    cache: "no-store",
  });
  if (!response.ok) {
    let message = "Request failed.";
    try {
      const payload = (await response.json()) as {
        error?: { message?: string };
      };
      message = payload.error?.message || message;
    } catch {}
    throw new Error(`Google Sheets API ${response.status}: ${message}`);
  }
  return response;
}

async function defaultAccessToken(): Promise<string> {
  const { getGoogleDriveAccess } = await import("@/lib/ec-drive");
  return (await getGoogleDriveAccess()).accessToken;
}

function quoteSheet(name: string): string {
  return `'${name.replaceAll("'", "''")}'`;
}

function formattingRequests(sheetId: number): JsonRecord[] {
  return [
    {
      updateSheetProperties: {
        properties: {
          sheetId,
          gridProperties: { frozenRowCount: 1, hideGridlines: true },
        },
        fields: "gridProperties.frozenRowCount,gridProperties.hideGridlines",
      },
    },
    {
      repeatCell: {
        range: {
          sheetId,
          startRowIndex: 0,
          endRowIndex: 1,
          startColumnIndex: 0,
          endColumnIndex: COLUMN_COUNT,
        },
        cell: {
          userEnteredFormat: {
            backgroundColor: HEADER_BACKGROUND,
            textFormat: {
              bold: true,
              foregroundColor: { red: 1, green: 1, blue: 1 },
            },
          },
        },
        fields:
          "userEnteredFormat(backgroundColor,textFormat.bold,textFormat.foregroundColor)",
      },
    },
  ];
}

export async function syncMicromShopifyPayoutsToSheet(
  monthsInput: unknown,
  options: { dryRun?: boolean } = {},
  context: MicromPayoutSyncContext = {},
): Promise<MicromPayoutSyncResult> {
  const months = normalizeMonths(monthsInput);
  const dryRun = options.dryRun === true;
  const spreadsheetId = context.spreadsheetId || MICROM_SPREADSHEET_ID;
  const base = `https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}`;
  const request = context.googleRequest || defaultGoogleRequest;
  const monthSet = new Set(months);

  const transactions = await fetchMicromBalanceTransactions(
    months,
    context.shopifyFetch,
  );
  let skippedTestRows = 0;
  const incoming: PayoutRow[] = [];
  for (const transaction of transactions) {
    if (transaction.test === true) {
      skippedTestRows += 1;
      continue;
    }
    const row = buildPayoutRow(transaction);
    if (row && monthSet.has(String(row[COL.month]))) incoming.push(row);
  }
  const countsByMonth = Object.fromEntries(
    months.map((month) => [
      month,
      incoming.filter((row) => row[COL.month] === month).length,
    ]),
  );

  const accessToken = await (context.getAccessToken || defaultAccessToken)();
  const metadataResponse = await request(
    accessToken,
    `${base}?fields=spreadsheetUrl,sheets.properties(sheetId,title)`,
  );
  const metadata = (await metadataResponse.json()) as {
    spreadsheetUrl?: string;
    sheets?: Array<{ properties?: { sheetId?: number; title?: string } }>;
  };
  const spreadsheetUrl =
    metadata.spreadsheetUrl ||
    `https://docs.google.com/spreadsheets/d/${spreadsheetId}/edit`;
  let sheetId = metadata.sheets?.find(
    (sheet) => sheet.properties?.title === PAYOUTS_SHEET_NAME,
  )?.properties?.sheetId;
  const sheetExists = sheetId !== undefined;
  const sheetRange = quoteSheet(PAYOUTS_SHEET_NAME);

  let existing: unknown[][] = [];
  if (sheetExists) {
    const headerResponse = await request(
      accessToken,
      `${base}/values/${encodeURIComponent(`${sheetRange}!A1:${LAST_COLUMN}1`)}?valueRenderOption=UNFORMATTED_VALUE`,
    );
    const header =
      ((await headerResponse.json()) as { values?: unknown[][] }).values?.[0] ??
      [];
    const headerIsEmpty = header.every((cell) => stringValue(cell) === "");
    if (
      !headerIsEmpty &&
      PAYOUT_HEADERS.some((name, index) => stringValue(header[index]) !== name)
    )
      throw new Error(
        `Tiêu đề tab ${PAYOUTS_SHEET_NAME} không khớp 17 cột chuẩn; dừng để tránh ghi đè sai.`,
      );
    const dataResponse = await request(
      accessToken,
      `${base}/values/${encodeURIComponent(`${sheetRange}!A2:${LAST_COLUMN}`)}?valueRenderOption=UNFORMATTED_VALUE`,
    );
    existing =
      ((await dataResponse.json()) as { values?: unknown[][] }).values ?? [];
  }
  const existingRowCount = existing.length;
  const merged = mergePayoutRows(existing, incoming, months);
  const result: MicromPayoutSyncResult = {
    months,
    dryRun,
    sheetCreated: !sheetExists && !dryRun,
    rowsWritten: incoming.length,
    replacedRows: merged.replacedRows,
    keptRows: merged.keptRows,
    totalRows: merged.rows.length,
    skippedTestRows,
    countsByMonth,
    spreadsheetUrl,
  };
  if (dryRun) return result;

  if (!sheetExists) {
    const createResponse = await request(accessToken, `${base}:batchUpdate`, {
      method: "POST",
      body: JSON.stringify({
        requests: [
          {
            addSheet: {
              properties: {
                title: PAYOUTS_SHEET_NAME,
                gridProperties: {
                  rowCount: Math.max(1000, merged.rows.length + 100),
                  columnCount: COLUMN_COUNT,
                },
              },
            },
          },
        ],
      }),
    });
    const created = (await createResponse.json()) as {
      replies?: Array<{ addSheet?: { properties?: { sheetId?: number } } }>;
    };
    sheetId = created.replies?.[0]?.addSheet?.properties?.sheetId;
    if (sheetId === undefined)
      throw new Error(`Không tạo được tab ${PAYOUTS_SHEET_NAME}.`);
  }

  const lastRow = merged.rows.length + 1;
  await request(accessToken, `${base}/values:batchUpdate`, {
    method: "POST",
    body: JSON.stringify({
      valueInputOption: "RAW",
      data: [
        {
          range: `${sheetRange}!A1:${LAST_COLUMN}${lastRow}`,
          majorDimension: "ROWS",
          values: [[...PAYOUT_HEADERS], ...merged.rows],
        },
      ],
    }),
  });
  if (existingRowCount + 1 > lastRow) {
    await request(
      accessToken,
      `${base}/values/${encodeURIComponent(`${sheetRange}!A${lastRow + 1}:${LAST_COLUMN}${existingRowCount + 1}`)}:clear`,
      { method: "POST", body: "{}" },
    );
  }
  await request(accessToken, `${base}:batchUpdate`, {
    method: "POST",
    body: JSON.stringify({ requests: formattingRequests(sheetId as number) }),
  });
  return result;
}
