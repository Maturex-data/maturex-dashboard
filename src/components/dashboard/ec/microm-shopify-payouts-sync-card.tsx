"use client";

import {
  CalendarDaysIcon,
  ExternalLinkIcon,
  EyeIcon,
  RefreshCwIcon,
  WalletIcon,
} from "lucide-react";
import { useState } from "react";
import { SectionCard } from "@/components/shared/section-card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

const MICROM_SHEET_URL =
  "https://docs.google.com/spreadsheets/d/15zckwx3zC-bY_AJsl19mFS1oRz7QkFL6NEW2huhxpuo/edit";

type SyncResponse = {
  error?: string;
  dryRun?: boolean;
  sheetCreated?: boolean;
  rowsWritten?: number;
  replacedRows?: number;
  keptRows?: number;
  totalRows?: number;
  countsByMonth?: Record<string, number>;
};

function currentVietnamMonth(): string {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-CA", {
      timeZone: "Asia/Ho_Chi_Minh",
      year: "numeric",
      month: "2-digit",
    })
      .formatToParts(new Date())
      .map((part) => [part.type, part.value]),
  );
  return `${parts.year}-${parts.month}`;
}

export function MicromShopifyPayoutsSyncCard({
  connected,
}: {
  connected: boolean;
}) {
  const [fromMonth, setFromMonth] = useState(currentVietnamMonth);
  const [toMonth, setToMonth] = useState(currentVietnamMonth);
  const [running, setRunning] = useState<"preview" | "sync" | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function run(dryRun: boolean): Promise<void> {
    if (
      !dryRun &&
      !window.confirm(
        `Ghi payout Shopify Microm ${fromMonth} → ${toMonth} vào tab Payouts? Dòng cũ của các tháng này sẽ được thay thế.`,
      )
    )
      return;
    setRunning(dryRun ? "preview" : "sync");
    setMessage(null);
    setError(null);
    try {
      const response = await fetch("/api/microm/shopify-payouts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ fromMonth, toMonth, dryRun }),
      });
      const payload = (await response.json()) as SyncResponse;
      if (!response.ok)
        throw new Error(payload.error || "Không thể đồng bộ payout Microm.");
      const perMonth = Object.entries(payload.countsByMonth ?? {})
        .map(([month, count]) => `${month}: ${count}`)
        .join(", ");
      setMessage(
        dryRun
          ? `Xem trước (chưa ghi): ${payload.rowsWritten ?? 0} giao dịch (${perMonth}); sẽ thay ${payload.replacedRows ?? 0} dòng cũ, giữ ${payload.keptRows ?? 0} dòng tháng khác, tổng ${payload.totalRows ?? 0} dòng.`
          : `Đã ghi ${payload.rowsWritten ?? 0} giao dịch (${perMonth}); thay ${payload.replacedRows ?? 0} dòng cũ, tổng ${payload.totalRows ?? 0} dòng${payload.sheetCreated ? ", đã tạo tab Payouts" : ""}.`,
      );
    } catch (syncError) {
      setError(
        syncError instanceof Error
          ? syncError.message
          : "Không thể đồng bộ payout Microm.",
      );
    } finally {
      setRunning(null);
    }
  }

  const disabled = !connected || !fromMonth || !toMonth || running !== null;

  return (
    <SectionCard
      icon={<WalletIcon className="size-3.5 stroke-[2.2]" />}
      title="Microm Shopify → Payouts"
      description="Đồng bộ balance transactions Shopify Payments của Microm vào tab Payouts (17 cột) của Microm_PL."
      action={
        <Badge
          variant="outline"
          className="border-indigo-500/20 bg-indigo-500/10 text-indigo-700 dark:text-indigo-300"
        >
          Shopify Payments
        </Badge>
      }
      contentClassName="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between"
      footer={
        <div className="flex w-full flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-xs text-muted-foreground">
            Thay dòng của các tháng đã chọn và dòng trùng ID; các tháng khác và
            tab khác giữ nguyên. Bấm lại không nhân đôi.
          </p>
          <a
            href={MICROM_SHEET_URL}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-indigo-700 hover:underline dark:text-indigo-300"
          >
            Mở Microm_PL <ExternalLinkIcon className="size-3.5" />
          </a>
        </div>
      }
    >
      <div className="max-w-xl space-y-1.5">
        <Label htmlFor="microm-payout-from" className="text-xs font-semibold">
          Tháng xử lý (GMT+7)
        </Label>
        <div className="flex flex-wrap items-center gap-2">
          <CalendarDaysIcon className="size-4 shrink-0 text-muted-foreground" />
          <Input
            id="microm-payout-from"
            type="month"
            value={fromMonth}
            onChange={(event) => setFromMonth(event.target.value)}
            disabled={running !== null}
            className="h-9 w-40"
            aria-label="Từ tháng"
          />
          <span className="text-xs text-muted-foreground">→</span>
          <Input
            id="microm-payout-to"
            type="month"
            value={toMonth}
            onChange={(event) => setToMonth(event.target.value)}
            disabled={running !== null}
            className="h-9 w-40"
            aria-label="Đến tháng"
          />
        </div>
        {(message || error) && (
          <p
            role={error ? "alert" : "status"}
            className={`pt-1 text-xs ${error ? "text-destructive" : "text-indigo-700 dark:text-indigo-300"}`}
          >
            {error || message}
          </p>
        )}
      </div>
      <div className="flex shrink-0 gap-2">
        <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={() => run(true)}
          disabled={disabled}
          className="h-9 gap-2 text-xs font-semibold"
        >
          <EyeIcon className="size-3.5" />
          {running === "preview" ? "Đang xem…" : "Xem trước"}
        </Button>
        <Button
          type="button"
          size="sm"
          onClick={() => run(false)}
          disabled={disabled}
          className="h-9 gap-2 bg-indigo-600 text-xs font-semibold text-white hover:bg-indigo-700"
        >
          <RefreshCwIcon
            className={`size-3.5 ${running === "sync" ? "animate-spin" : ""}`}
          />
          {running === "sync" ? "Đang đồng bộ…" : "Đồng bộ payout"}
        </Button>
      </div>
    </SectionCard>
  );
}
