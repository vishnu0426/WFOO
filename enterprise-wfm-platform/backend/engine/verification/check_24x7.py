"""
24x7 coverage check: can the scheduler cover every hour of every day (nights and weekends included) with different agents, and where does it fall short when too few people may work nights?

The coverage is counted here from the shifts the solver returned, by code that does not use the solver's own counters: a shift that starts late in the evening is counted on the next
day too. Run:  python verification/check_24x7.py
"""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
import scheduling  # noqa: E402
import wfm_pb2  # noqa: E402

SPD = 96
STARTS = (0, 16, 32, 48, 64, 80)         # 00:00 04:00 08:00 12:00 16:00 20:00  -- the 20:00 shift runs to 04:00 the next day
LENGTH = 32                               # 8 hours
NEED = 3                                  # people needed every hour, all day, all week
DAYS = 7


def build(n_emp: int, night_people: int, time_limit: int = 30):
    req = wfm_pb2.ScheduleRequest(days=DAYS, first_dow=0, time_limit_sec=time_limit, w_under=100, w_over=10, w_hours=20, w_pref=2, w_fair=5, workers=4)
    for _ in range(DAYS):
        for _ in range(SPD):
            req.required.append(NEED)
    for e in range(n_emp):
        req.employees.add(id=e, max_week_slots=40 * 4, min_week_slots=32 * 4, max_consecutive=5, rest_slots=44, max_days_week=5)
        for d in range(DAYS):
            for t, st in enumerate(STARTS):
                night = st + LENGTH > SPD or st < 24            # runs past midnight, or starts in the small hours
                if night and e >= night_people:
                    continue                                    # this person is not allowed on nights
                req.options.add(employee=e, day=d, template=t, start_slot=st, length_slots=LENGTH, preference=0)
    return req


def coverage(res):
    """People on shift in each slot of each day, counted from the assignments (a shift past midnight also covers the next day)."""
    cov = [[0] * SPD for _ in range(DAYS)]
    for a in res.assignments:
        for k in range(a.length_slots):
            s = a.start_slot + k
            d = a.day + s // SPD
            if d < DAYS:
                cov[d][s % SPD] += 1
    return cov


def report(title, n_emp, night_people):
    req = build(n_emp, night_people)
    res = scheduling.solve(req)
    cov = coverage(res)
    short_slots = [(d, s) for d in range(DAYS) for s in range(SPD) if cov[d][s] < NEED]
    by_hour = {}
    for d, s in short_slots:
        by_hour.setdefault(s // 4, 0)
        by_hour[s // 4] += NEED - cov[d][s]
    total = DAYS * SPD
    print(f"\n{title}: {n_emp} agents, {night_people} allowed on nights, need {NEED} every hour  ->  status {res.status}")
    print(f"  intervals covered fully: {total - len(short_slots)}/{total}  ({100 * (total - len(short_slots)) / total:.1f}%)")
    if by_hour:
        print("  shortfall by hour of day (person-intervals short, summed over the week): " + ", ".join(f"{h:02d}:00={n}" for h, n in sorted(by_hour.items())))
    else:
        print("  every hour of every day has at least the people needed")
    people = {a.employee for a in res.assignments}
    night_workers = {a.employee for a in res.assignments if a.start_slot + a.length_slots > SPD or a.start_slot < 24}
    print(f"  people used: {len(people)}; people on a night/overnight shift: {len(night_workers)}")
    return len(short_slots), res.status


if __name__ == "__main__":
    full, st1 = report("A. everyone may work nights", 24, 24)
    few, st2 = report("B. only 4 may work nights", 24, 4)
    print("\nResult: " + ("A covers the whole week" if full == 0 else f"A leaves {full} intervals short") + "; " + (f"B leaves {few} intervals short (too few night people)" if few else "B also covers the week"))
