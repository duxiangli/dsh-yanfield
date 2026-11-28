"use client";

import * as React from "react";
import { Flame } from "lucide-react";
import { Card } from "@/components/ui/kit";
import { useApi, useDataChanged } from "@/lib/client/api";
import type { DashboardStats } from "@/lib/types";
import { useT } from "@/lib/i18n";
import { formatWords } from "@/lib/ui/cn";

/**
 * 写作统计仪表盘：近 14 天逐日字数柱状图 + 连续写作天数 + 本周/今日/日均。
 * 数据来自 /api/stats（word_snapshots 逐日快照），纯 CSS 柱状图，零图表依赖。
 */
export function WritingStats() {
  const tr = useT();
  const { data, refresh } = useApi<DashboardStats>("/api/stats");
  useDataChanged(refresh, ["chapters", "novels"]);
  if (!data) return null;

  const daily = data.daily ?? [];
  const max = Math.max(1, ...daily.map((day) => day.words));
  const activeDays = daily.filter((day) => day.words > 0).length;
  const avg = daily.length > 0 ? Math.round(daily.reduce((sum, day) => sum + day.words, 0) / daily.length) : 0;
  const first = daily[0]?.date.slice(5).replace("-", "/");
  const last = daily[daily.length - 1]?.date.slice(5).replace("-", "/");

  return (
    <Card className="p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-[13px] font-medium text-ink">{tr("写作统计")}</h3>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11.5px] text-ink-3">
          <span className="inline-flex items-center gap-1">
            <Flame className="size-3.5 text-accent" aria-hidden />
            {data.streakDays > 0 ? tr("连续写作 {days} 天", { days: data.streakDays }) : tr("今天还没动笔")}
          </span>
          <span>{tr("本周 {words} 字", { words: formatWords(data.weekWords) })}</span>
          <span>{tr("今日 {words} 字", { words: formatWords(data.todayWords) })}</span>
          <span>{tr("日均 {words} 字", { words: formatWords(avg) })}</span>
        </div>
      </div>

      {daily.length > 0 ? (
        <div className="mt-3">
          <div className="flex h-16 items-end gap-[3px]" role="img" aria-label={tr("近 14 天每日字数")}>
            {daily.map((day) => (
              <div
                key={day.date}
                className="group relative flex-1"
                title={`${day.date} · ${day.words} 字`}
              >
                <div
                  className={day.words > 0 ? "w-full rounded-t-sm bg-accent/70 transition-colors group-hover:bg-accent" : "w-full rounded-t-sm bg-line"}
                  style={{ height: day.words > 0 ? `${Math.max(6, Math.round((day.words / max) * 60))}px` : "2px" }}
                />
              </div>
            ))}
          </div>
          <div className="mt-1 flex items-center justify-between text-[10.5px] text-ink-3">
            <span>{first}</span>
            <span>{tr("近 14 天 · {days} 天动笔", { days: activeDays })}</span>
            <span>{last}</span>
          </div>
        </div>
      ) : (
        <p className="mt-2 text-[11.5px] text-ink-3">{tr("还没有写作记录，写第一章就会出现在这里。")}</p>
      )}
    </Card>
  );
}