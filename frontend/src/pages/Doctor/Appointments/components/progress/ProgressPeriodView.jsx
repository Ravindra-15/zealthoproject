/**
 * Progress Report — Week / Month switch for one period box.
 *  Week  → DayBarChart: 7 days per page, swipe for earlier days
 *  Month → MonthOverview: the whole month in one chart + a day-by-day table
 * The Month view needs more than 7 days (a month period, or the 4 weeks of
 * a weekly plan's month); otherwise only the week chart is shown.
 */
import DayBarChart from "./DayBarChart";
import MonthOverview from "./MonthOverview";

export default function ProgressPeriodView({ days = [], monthDays, habits = [], tab, onTab, accent, view = "month", onView }) {
  const allDays = monthDays && monthDays.length ? monthDays : days;
  const canMonth = allDays.length > 7;
  const current = canMonth ? view : "week";

  return (
    <>
      {canMonth && (
        <div className="flex items-center gap-1 p-1 bg-[#F3F4F6] rounded-xl w-fit mb-3" role="tablist" aria-label="Progress view">
          {[
            { key: "week", label: "Weekly" },
            { key: "month", label: "Monthly" },
          ].map((v) => (
            <button
              key={v.key}
              type="button"
              role="tab"
              aria-selected={current === v.key}
              onClick={() => onView?.(v.key)}
              className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                current === v.key ? "bg-white shadow-sm text-[#1F2937]" : "text-[#6B7280] hover:text-[#1F2937]"
              }`}
              style={current === v.key ? { color: accent } : undefined}
            >
              {v.label}
            </button>
          ))}
        </div>
      )}
      {current === "month" ? (
        <MonthOverview days={allDays} habits={habits} tab={tab} onTab={onTab} accent={accent} />
      ) : (
        <DayBarChart days={days} habits={habits} tab={tab} onTab={onTab} accent={accent} />
      )}
    </>
  );
}
