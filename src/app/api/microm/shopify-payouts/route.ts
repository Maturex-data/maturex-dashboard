import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { ACCESS_COOKIE_NAME, verifyAccessToken } from "@/lib/jwt-service";
import {
  monthsBetween,
  syncMicromShopifyPayoutsToSheet,
} from "@/lib/microm/shopify-payouts-sheet-sync";

export async function POST(request: Request) {
  const cookieStore = await cookies();
  const token = cookieStore.get(ACCESS_COOKIE_NAME)?.value;
  const user = token ? await verifyAccessToken(token) : null;
  if (!user || user.role !== "admin") {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }

  let body: { fromMonth?: unknown; toMonth?: unknown; dryRun?: unknown };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return NextResponse.json(
      { error: "Request body không hợp lệ." },
      { status: 400 },
    );
  }

  let months: string[];
  try {
    months = monthsBetween(String(body.fromMonth), String(body.toMonth));
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error ? error.message : "Khoảng tháng không hợp lệ.",
      },
      { status: 400 },
    );
  }

  try {
    const result = await syncMicromShopifyPayoutsToSheet(months, {
      dryRun: body.dryRun === true,
    });
    return NextResponse.json({ success: true, ...result });
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "Không thể đồng bộ payout Shopify Microm.",
      },
      { status: 500 },
    );
  }
}
