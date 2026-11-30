"""
A long plan is solved one week (window) at a time. A night shift that starts on a window's last day runs into the next window's first hours, and nothing else can cover those hours
(no shift starts in the small hours). The test builds a plan where only night shifts can cover the early hours and checks that the first hours of every later window are covered.
Found on real data: a 4-week plan starting on a Wednesday had nobody on shift from 00:00 to 06:00 on each later Wednesday.
"""
from collections import defaultdict

import scheduling
import wfm_pb2

SPD = 96
NEED = 2
DAYS = 14                      # two windows of seven days
# starts 08:00, 16:00 and 21:00-23:30: the small hours (00:00-06:00) can only be covered by the night starts of the evening before
STARTS = (32, 64, 84, 88, 92)
LENGTH = 32


def build(n_emp=40):
    req = wfm_pb2.ScheduleRequest(days=DAYS, first_dow=0, time_limit_sec=40, w_under=100, w_over=10, w_hours=20, w_pref=2, w_fair=5, workers=4)
    for _ in range(DAYS * SPD):
        req.required.append(NEED)
    for e in range(n_emp):
        req.employees.add(id=e, max_week_slots=40 * 4, min_week_slots=32 * 4, max_consecutive=5, rest_slots=44, max_days_week=5)
        for d in range(DAYS):
            for t, st in enumerate(STARTS):
                req.options.add(employee=e, day=d, template=t, start_slot=st, length_slots=LENGTH, preference=0)
    return req


def coverage(res):
    cov = defaultdict(int)
    for a in res.assignments:
        for k in range(a.length_slots):
            cov[a.day * SPD + a.start_slot + k] += 1
    return cov


def test_first_hours_of_every_later_window_are_covered():
    req = build()
    res = scheduling.solve_period(req)
    assert res.status in ("OPTIMAL", "FEASIBLE")
    cov = coverage(res)
    first_hours = range(7 * SPD, 7 * SPD + 24)            # 00:00-06:00 of the second window's first day
    empty = [s - 7 * SPD for s in first_hours if cov[s] == 0]
    assert not empty, f"nobody on shift in {len(empty)} of the first 24 quarter-hours of the second window (slots {empty[:5]}...)"
    short = sum(max(0, NEED - cov[s]) for s in first_hours)
    assert short <= 4, f"{short} person-quarter-hours short at the start of the second window"


def test_the_window_before_does_not_double_cover_them():
    """The next window knows what the window before already put there, so it does not add the same people again."""
    req = build()
    res = scheduling.solve_period(req)
    cov = coverage(res)
    over = sum(max(0, cov[s] - (NEED + 3)) for s in range(7 * SPD, 7 * SPD + 24))
    assert over == 0, f"{over} quarter-hours with far more people than needed at the start of the second window"


def test_skills_are_carried_across_the_boundary_too():
    """With two skills each needing one person all the time, the people the week before already has on its last night count against THEIR skill, so the next week does not add the same skill again."""
    req = build(n_emp=40)
    for e in req.employees:
        e.skill_ids.append(1 if e.id % 2 == 0 else 2)
    for sid in (1, 2):
        sk = req.skill_requirements.add(id=sid)
        sk.required.extend([1] * (DAYS * SPD))
    del req.required[:]
    req.required.extend([2] * (DAYS * SPD))
    res = scheduling.solve_period(req)
    assert res.status in ("OPTIMAL", "FEASIBLE")
    holds = {e.id: (1 if e.id % 2 == 0 else 2) for e in req.employees}
    for sid in (1, 2):
        cov = defaultdict(int)
        for a in res.assignments:
            if holds[a.employee] == sid:
                for k in range(a.length_slots):
                    cov[a.day * SPD + a.start_slot + k] += 1
        first = range(7 * SPD, 7 * SPD + 24)
        empty = [s - 7 * SPD for s in first if cov[s] == 0]
        assert not empty, f"skill {sid}: nobody with it on shift in {len(empty)} of the first 24 quarter-hours of the second week"
        over = sum(max(0, cov[s] - 3) for s in first)
        assert over == 0, f"skill {sid}: {over} quarter-hours with far more than needed at the start of the second week"
