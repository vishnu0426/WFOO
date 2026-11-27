/** What depends on a forecast, in words: the schedules built on it. Shown before a forecast is withdrawn or deleted. */
import React from "react";

import { t as tr } from '../../i18n';
export type Usage = { schedules: { count: number; published: number; items: { id: string; name: string; status: string; from: string; to: string }[] } };

export const UsageNote: React.FC<{ usage: Usage | null; verb: string }> = ({ usage, verb }) => {
  if (!usage) return null;
  const { count, published, items } = usage.schedules;
  if (count === 0) return <p className="mt-2 text-[#6B6B6B]">{tr("a.UsageNote.noScheduleWasBuiltOn")}</p>;
  return (
    <div className="mt-2 rounded-md border border-[#E9D9B4] bg-[#FFF8E6] p-2.5 text-[12px]">
      <div className="font-medium text-[#8F6200]">{count} {count === 1 ? tr("a.UsageNote.scheduleWas") : tr("a.UsageNote.schedulesWere")}{' '}{tr("a.UsageNote.builtOnIt")}{published ? tr("a.UsageNote.published", { published }) : ""}.</div>
      <p className="mt-0.5 text-[#6B6B6B]">{tr("a.UsageNote.theyKeepTheirShiftsAfter", { verb })}</p>
      <ul className="mt-1 list-disc ps-4">{items.slice(0, 5).map((x) => <li key={x.id}>{x.name} <span className="text-[#6B6B6B]">· {x.status.toLowerCase()}</span></li>)}{count > 5 && <li className="list-none text-[#6B6B6B]">and {count - 5} more</li>}</ul>
    </div>
  );
};
