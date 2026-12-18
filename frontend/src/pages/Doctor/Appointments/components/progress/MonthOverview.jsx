/**
 * ============================================
 * Progress Report — whole-month overview (chart + day-by-day table)
 * ============================================
 * Every day of the month in ONE chart (no paging), plus a table with one
 * column per tracker so the whole month's values can be read at a glance.
 *  - Tabs: "Overall" = share of the day's goals met (green / red) + one tab
 *    per tracker = its real value, with a dashed goal line if a goal is set
 *  - Tap a bar → that day is highlighted in the table
 *  - Table: past days only; ✓ / ✗ against the goal; average row at the end
 *
 * Props: days (report period days), habits, tab, onTab, accent
 * ============================================
 */
import { useMemo, useState } from "react";
import { Check, X } from "lucide-react";

const GREEN = "#22C55E";
const RED = "#EF4444";
const GRAY = "#E5E7EB";

const asDate = (key) => new Date(`${key}T00:00:00Z`);
const fmt = (key, opts) => asDate(key).toLocaleDateString("en-US", { timeZone: "UTC", ...opts });
const fmtNum = (n) =>
  n == null || Number.isNaN(Number(n)) ? "—" : Number(n).toLocaleString("en-US", { maximumFractionDigits: 1 });
const hasGoal = (h) => h && h.averageGoal != null && !Number.isNaN(Number(h.averageGoal));
const idOf = (h) => String(h.habitId);

export default function MonthOverview({ days = [], habits = [], tab = "overall", onTab, accent = "#F97316" }) {
  const [selected, setSelected] = useState(null);
  const habit = tab === "overall" ? null : habits.find((h) => idOf(h) === tab) || null;
  const activeTab = habit ? tab : "overall";
  const past = useMemo(() => days.filter((d) => !d.isFuture), [days]);

  // 📏 scale = highest value this month (or the goal)
  const scaleMax = useMemo(() => {
    if (!habit) return 1;
    let m = hasGoal(habit) ? Number(habit.averageGoal) : 0;
    days.forEach((d) => {
      const v = d.values?.[idOf(habit)];
      if (v != null && v > m) m = v;
    });
    return m > 0 ? m * 1.1 : 1;
  }, [habit, days]);

  const barFor = (d) => {
    if (d.isFuture) return { future: true, label: "upcoming" };
    if (!habit) {
      if (!d.habitsLogged) return { empty: true, label: "nothing logged" };
      const pct = d.goalsCounted ? d.goalsMet / d.goalsCounted : habits.length ? d.habitsLogged / habits.length : 1;
      return {
        h: Math.max(8, Math.round(pct * 100)),
        color: d.color === "red" ? RED : GREEN,
        label: d.goalsCounted ? `${d.goalsMet} of ${d.goalsCounted} goals met` : `${d.habitsLogged} logged`,
      };
    }
    const v = d.values?.[idOf(habit)];
    if (v == null) return { empty: true, label: "not logged" };
    const below = hasGoal(habit) && v < Number(habit.averageGoal);
    return {
      h: Math.max(4, Math.min(100, Math.round((v / scaleMax) * 100))),
      color: habit.colorHex || accent,
      dim: below,
      label: `${fmtNum(v)} ${habit.unit}`,
    };
  };

  // 🧮 month summary
  const summary = useMemo(() => {
    if (!habit) {
      const logged = past.filter((d) => d.habitsLogged > 0);
      const onTarget = logged.filter((d) => d.color === "green").length;
      const met = past.reduce((a, d) => a + (d.goalsMet || 0), 0);
      const counted = past.reduce((a, d) => a + (d.goalsCounted || 0), 0);
      return [
        { label: "Days on target", value: `${onTarget} / ${past.length}` },
        { label: "Days logged", value: `${logged.length}` },
        { label: "Goals met", value: counted ? `${Math.round((met / counted) * 100)}%` : "—" },
      ];
    }
    const id = idOf(habit);
    const vals = past.map((d) => d.values?.[id]).filter((v) => v != null);
    const total = vals.reduce((a, b) => a + b, 0);
    const best = vals.length ? Math.max(...vals) : null;
    const goalDays = hasGoal(habit) ? vals.filter((v) => v >= Number(habit.averageGoal)).length : null;
    return [
      { label: "Daily average", value: vals.length ? `${fmtNum(total / vals.length)} ${habit.unit}` : "—" },
      { label: "Month total", value: vals.length ? `${fmtNum(total)} ${habit.unit}` : "—" },
      { label: "Best day", value: best == null ? "—" : `${fmtNum(best)} ${habit.unit}` },
      goalDays == null
        ? { label: "Days logged", value: `${vals.length}` }
        : { label: `Days at goal (${fmtNum(habit.averageGoal)})`, value: `${goalDays} / ${vals.length}` },
    ];
  }, [habit, past]);

  const goalPct = habit && hasGoal(habit) ? Math.min(100, (Number(habit.averageGoal) / scaleMax) * 100) : null;
  const n = Math.max(days.length, 1);
  // label every day on wide screens; on phones only 1st, every 5th, last and today
  const showOnPhone = (d, i) => i === 0 || i === days.length - 1 || d.isToday || (i + 1) % 5 === 0;

  // 📋 table averages (past days with a value)
  const averages = habits.map((h) => {
    const vals = past.map((d) => d.values?.[idOf(h)]).filter((v) => v != null);
    return vals.length ? vals.reduce((a, b) => a + b, 0) / vals.length : null;
  });

  return (
    <div className="mb-5">
      {/* 🔖 Tabs */}
      <div className="flex gap-2 overflow-x-auto pb-2 -mx-1 px-1 mb-3 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden" role="tablist" aria-label="Chart view">
        {[{ key: "overall", name: "Overall", color: accent }, ...habits.map((h) => ({ key: idOf(h), name: h.trackerName, color: h.colorHex || accent }))].map((t) => {
          const on = activeTab === t.key;
          return (
            <button
              key={t.key}
              type="button"
              role="tab"
              aria-selected={on}
              onClick={() => onTab?.(t.key)}
              className={`shrink-0 inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-semibold border transition-colors ${
                on ? "text-white border-transparent" : "bg-white text-[#4B5563] border-[#E5E7EB] hover:border-[#D1D5DB]"
              }`}
              style={on ? { backgroundColor: t.color } : undefined}
            >
              {t.key !== "overall" && !on && <span className="w-2 h-2 rounded-full" style={{ backgroundColor: t.color }} />}
              {t.name}
            </button>
          );
        })}
      </div>

      {/* 📈 Month summary */}
      <div className={`grid gap-2 mb-3 ${summary.length === 4 ? "grid-cols-2 sm:grid-cols-4" : "grid-cols-3"}`}>
        {summary.map((s) => (
          <div key={s.label} className="rounded-xl bg-[#F9FAFB] border border-[#EEF0F4] px-3 py-2">
            <p className="text-[10px] text-[#9CA3AF] font-medium leading-tight">{s.label}</p>
            <p className="text-sm sm:text-base font-bold text-[#1F2937] leading-tight mt-0.5">{s.value}</p>
          </div>
        ))}
      </div>

      {/* 📊 Every day of the month */}
      <div className="pt-3">
        <div className="relative h-36 sm:h-44 border-b border-[#E5E7EB]">
          {goalPct != null && (
            <div className="absolute left-0 right-0 border-t border-dashed border-[#9CA3AF] pointer-events-none z-10" style={{ bottom: `${goalPct}%` }}>
              <span className="absolute right-0 -top-4 text-[10px] font-semibold text-[#6B7280] bg-white/90 px-1 rounded">
                Goal {fmtNum(habit.averageGoal)}
              </span>
            </div>
          )}
          <div className="absolute inset-0 grid items-end gap-[2px] sm:gap-1" style={{ gridTemplateColumns: `repeat(${n}, minmax(0, 1fr))` }}>
            {days.map((d) => {
              const b = barFor(d);
              const on = d.date === selected;
              return (
                <button
                  key={d.date}
                  type="button"
                  disabled={d.isFuture}
                  onClick={() => setSelected(on ? null : d.date)}
                  aria-pressed={on}
                  aria-label={`${fmt(d.date, { weekday: "long", day: "numeric", month: "short" })}: ${b.label}`}
                  className="h-full flex items-end justify-center focus:outline-none disabled:cursor-default"
                >
                  {b.future ? (
                    <span className="w-full h-1.5 rounded-t-sm border border-dashed border-[#D1D5DB]" />
                  ) : b.empty ? (
                    <span className="w-full h-1 rounded-t-sm" style={{ backgroundColor: GRAY }} />
                  ) : (
                    <span
                      className="w-full rounded-t-sm"
                      style={{
                        height: `${b.h}%`,
                        backgroundColor: b.color,
                        opacity: b.dim ? 0.45 : 1,
                        outline: on ? `2px solid ${accent}` : undefined,
                        outlineOffset: on ? 1 : undefined,
                      }}
                    />
                  )}
                </button>
              );
            })}
          </div>
        </div>
        <div className="grid gap-[2px] sm:gap-1 pt-1" style={{ gridTemplateColumns: `repeat(${n}, minmax(0, 1fr))` }}>
          {days.map((d, i) => (
            <p
              key={d.date}
              className={`text-center text-[9px] sm:text-[10px] leading-tight ${showOnPhone(d, i) ? "" : "invisible sm:visible"} ${
                d.isToday ? "font-bold" : d.isFuture ? "text-[#D1D5DB]" : "text-[#6B7280]"
              }`}
              style={d.isToday || d.date === selected ? { color: accent } : undefined}
            >
              {fmt(d.date, { day: "numeric" })}
            </p>
          ))}
        </div>
        {days.length > 0 && (
          <p className="text-[10px] text-[#9CA3AF] text-center mt-1">
            {fmt(days[0].date, { month: "short", day: "numeric" })} – {fmt(days[days.length - 1].date, { month: "short", day: "numeric" })}
          </p>
        )}
      </div>

      {/* 📋 Day-by-day table */}
      <div className="mt-4 rounded-xl border border-[#E7EAF3] overflow-hidden">
        <div className="overflow-x-auto">
          <table className="min-w-full text-xs">
            <thead className="bg-[#F9FAFB] text-[#6B7280]">
              <tr>
                <th className="sticky left-0 bg-[#F9FAFB] text-left font-semibold px-3 py-2 whitespace-nowrap">Date</th>
                {habits.map((h) => (
                  <th key={idOf(h)} className="text-right font-semibold px-3 py-2 whitespace-nowrap">
                    <span className="inline-flex items-center gap-1.5">
                      <span className="w-2 h-2 rounded-full" style={{ backgroundColor: h.colorHex || accent }} />
                      {h.trackerName}
                    </span>
                    <span className="block text-[10px] font-normal text-[#9CA3AF]">
                      {h.unit}{hasGoal(h) ? ` · goal ${fmtNum(h.averageGoal)}` : ""}
                    </span>
                  </th>
                ))}
                <th className="text-right font-semibold px-3 py-2 whitespace-nowrap">Goals met</th>
              </tr>
            </thead>
            <tbody>
              {past.length === 0 ? (
                <tr>
                  <td colSpan={habits.length + 2} className="px-3 py-6 text-center text-[#9CA3AF]">No days to show yet.</td>
                </tr>
              ) : (
                past.map((d) => {
                  const on = d.date === selected;
                  return (
                    <tr key={d.date} className={`border-t border-[#F1F3F7] ${on ? "bg-orange-50/60" : ""}`}>
                      <td className={`sticky left-0 px-3 py-2 whitespace-nowrap font-medium text-[#374151] ${on ? "bg-orange-50" : "bg-white"}`}>
                        {fmt(d.date, { weekday: "short", day: "numeric", month: "short" })}
                        {d.isToday && <span className="ml-1 text-[10px] font-semibold" style={{ color: accent }}>Today</span>}
                      </td>
                      {habits.map((h) => {
                        const v = d.values?.[idOf(h)];
                        const goal = hasGoal(h);
                        const met = v != null && goal && v >= Number(h.averageGoal);
                        return (
                          <td key={idOf(h)} className="px-3 py-2 text-right whitespace-nowrap">
                            {v == null ? (
                              <span className="text-[#D1D5DB]">—</span>
                            ) : (
                              <span className="inline-flex items-center gap-1 font-semibold text-[#1F2937]">
                                {fmtNum(v)}
                                {goal &&
                                  (met ? (
                                    <Check size={12} className="text-[#16A34A]" aria-label="goal met" />
                                  ) : (
                                    <X size={12} className="text-[#DC2626]" aria-label="below goal" />
                                  ))}
                              </span>
                            )}
                          </td>
                        );
                      })}
                      <td className="px-3 py-2 text-right whitespace-nowrap text-[#4B5563]">
                        {d.goalsCounted ? `${d.goalsMet} / ${d.goalsCounted}` : d.habitsLogged ? `${d.habitsLogged} logged` : "—"}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
            {past.length > 0 && habits.length > 0 && (
              <tfoot className="bg-[#F9FAFB] border-t border-[#E7EAF3]">
                <tr>
                  <td className="sticky left-0 bg-[#F9FAFB] px-3 py-2 font-semibold text-[#374151]">Average</td>
                  {averages.map((a, i) => (
                    <td key={idOf(habits[i])} className="px-3 py-2 text-right font-semibold text-[#1F2937] whitespace-nowrap">
                      {a == null ? "—" : `${fmtNum(a)} ${habits[i].unit}`}
                    </td>
                  ))}
                  <td />
                </tr>
              </tfoot>
            )}
          </table>
        </div>
      </div>
    </div>
  );
}
