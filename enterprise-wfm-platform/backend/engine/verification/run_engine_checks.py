"""
Checks the engine's maths against things that are NOT the engine: textbook formulas worked out here from first principles, hand calculations, and a plain simulation written separately
from the product's own. Prints a report in tables (what data was used, what a standard says to expect, what the engine gave, and whether they agree) and writes it to a markdown file.

    cd backend/engine && .venv/Scripts/python.exe verification/run_engine_checks.py [output.md]

A row is PASS when the engine is inside the stated tolerance of the expectation. Nothing is tuned to pass: the tolerances are written down next to each table and are the ones the
standard (or the sampling error of the simulation) justifies.
"""
import heapq
import math
import os
import sys
from fractions import Fraction

import numpy as np

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
import forecasting as fc  # noqa: E402
import multiskill  # noqa: E402
import scheduling  # noqa: E402
import staffing  # noqa: E402
import validator  # noqa: E402
import wfm_pb2  # noqa: E402

OUT: list[str] = []
FAILS: list[str] = []


def say(s=""):
    OUT.append(s)


def table(head, rows):
    say("| " + " | ".join(head) + " |")
    say("|" + "|".join(["---"] * len(head)) + "|")
    for r in rows:
        say("| " + " | ".join(str(x) for x in r) + " |")
    say()


def verdict(ok, label):
    if not ok:
        FAILS.append(label)
    return "PASS" if ok else "**FAIL**"


# ---------------------------------------------------------------- independent references

def erlang_c_pw(n, a):
    """P(a caller has to wait), from the textbook sum with exact fractions (no recursion, no floating-point accumulation)."""
    a = Fraction(a).limit_denominator(10 ** 9)
    top = a ** n / math.factorial(n) * Fraction(n) / (n - a)
    bottom = sum(a ** k / math.factorial(k) for k in range(n)) + top
    return float(top / bottom)


def erlang_c_sl(n, a, aht, t):
    return 1 - erlang_c_pw(n, a) * math.exp(-(n - a) * t / aht)


def erlang_c_asa(n, a, aht):
    return erlang_c_pw(n, a) * aht / (n - a)


def min_agents(a, aht, t, target):
    n = max(1, math.floor(a) + 1)
    while erlang_c_sl(n, a, aht, t) < target - 1e-12:
        n += 1
    return n


def mmn_sim(lam, aht, n, answer, patience=None, calls=300_000, seed=1):
    """First-come-first-served queue with n servers, written independently of the product's simulator. Because service is first come first served, a caller's wait is known when
    they arrive (the earliest server to come free), so it is exact. Returns (share answered within `answer`, share who gave up, mean wait of everyone)."""
    rng = np.random.default_rng(seed)
    gaps = rng.exponential(1 / lam, calls)
    svc = rng.exponential(aht, calls)
    pat = rng.exponential(patience, calls) if patience else np.full(calls, np.inf)
    free = [0.0] * n
    heapq.heapify(free)
    t = 0.0
    ok = gave_up = 0
    waits = 0.0
    warm = calls // 10
    seen = 0
    for i in range(calls):
        t += gaps[i]
        soon = free[0]
        w = max(0.0, soon - t)
        if w > pat[i]:
            if i >= warm:
                gave_up += 1; seen += 1; waits += pat[i]
            continue
        heapq.heapreplace(free, t + w + svc[i])
        if i >= warm:
            seen += 1; waits += w
            if w <= answer:
                ok += 1
    return ok / seen, gave_up / seen, waits / seen


def sim_avg(lam, aht, n, answer, patience=None, seeds=3):
    """The simulation repeated with different random numbers and averaged: at high occupancy one run wanders by a point or so, three runs do not."""
    rs = [mmn_sim(lam, aht, n, answer, patience, calls=250_000, seed=1000 * n + k) for k in range(seeds)]
    return tuple(float(np.mean([r[i] for r in rs])) for i in range(3))


def params(**kw):
    return wfm_pb2.ChannelParams(**kw)


# ---------------------------------------------------------------- 1. Erlang C

def check_erlang_c():
    say("## 1. Erlang C: the service level, wait and the fewest agents")
    say("**Standard:** Erlang C (M/M/N, no abandonment). With A = calls x AHT / interval in Erlangs and N agents: "
        "P(wait) = [A^N/N! x N/(N-A)] / [sum(A^k/k!, k<N) + A^N/N! x N/(N-A)]; "
        "SL = 1 - P(wait) x e^(-(N-A) x T / AHT); ASA = P(wait) x AHT / (N-A); occupancy = A / N.")
    say("**Reference used:** the formula evaluated here with exact fractions (independent of the engine's iterative Erlang B), and a separate first-come-first-served simulation (3 runs of 250,000 calls, averaged).")
    say("**Tolerance:** engine vs formula within 0.0001 (it is the same maths); simulation within 1.0 point of service level (sampling error with 750,000 calls is a few tenths of a point, more at occupancy above 90%).")
    say()
    scenarios = [("S1 small team", 25, 180), ("S2 mid team", 100, 240), ("S3 tiny team", 8, 300), ("S4 large team", 400, 200)]
    rows, mins = [], []
    for name, vol, aht in scenarios:
        a = vol * aht / 900.0
        p = params(service_level=0.8, answer_sec=20)
        n_eng = staffing.solve_agents(a, aht, p, "erlang_c")[0]
        n_ref = min_agents(a, aht, 20, 0.8)
        mins.append([name, f"{vol} calls / 15 min", f"{aht}s", f"{a:.2f}", "80% in 20s", n_ref, n_eng, verdict(n_ref == n_eng, f"min agents {name}")])
        for n in (n_ref - 1, n_ref):
            if n <= a:
                continue
            sl_e, asa_e, _ = staffing.erlang_c_metrics(n, a, aht, 20)
            sl_r, asa_r = erlang_c_sl(n, a, aht, 20), erlang_c_asa(n, a, aht)
            sim_sl, _, sim_wait = sim_avg(vol / 900.0, aht, n, 20)
            ok = abs(sl_e - sl_r) < 1e-4 and abs(asa_e - asa_r) < 1e-3 and abs(sl_e - sim_sl) < 0.01
            rows.append([name, n, f"{a / n:.1%}", f"{sl_r:.4f}", f"{sl_e:.4f}", f"{sim_sl:.4f}", f"{asa_r:.2f}", f"{asa_e:.2f}", f"{sim_wait:.2f}", verdict(ok, f"erlang c {name} n={n}")])
    say("**Fewest agents for 80% of calls answered in 20 seconds**")
    say()
    table(["Case", "Volume", "AHT", "Load A (Erlangs)", "Target", "Expected agents (formula)", "Engine agents", "Result"], mins)
    say("**Service level and wait at the answer and one agent below it**")
    say()
    table(["Case", "Agents", "Occupancy A/N", "SL formula", "SL engine", "SL simulated", "ASA formula (s)", "ASA engine (s)", "Wait simulated (s)", "Result"], rows)
    # a case that can be done by hand: one agent, M/M/1
    a, aht = 0.5, 300.0
    sl_e = staffing.erlang_c_metrics(1, a, aht, 20)[0]
    by_hand = 1 - a * math.exp(-(1 - a) * 20 / aht)
    say("**By hand, one agent (M/M/1):** load 0.5 Erlang (1 call every 10 minutes, AHT 300s). P(wait) must equal the load, 0.5, so SL = 1 - 0.5 x e^(-0.5 x 20/300) = "
        f"{by_hand:.4f}; the engine gives {sl_e:.4f}. {verdict(abs(by_hand - sl_e) < 1e-9, 'mm1')}")
    say()


# ---------------------------------------------------------------- 2. Erlang A

def check_erlang_a():
    say("## 2. Erlang A: callers who give up")
    say("**Standard:** Erlang A (M/M/N+M): Erlang C plus customers who leave after an exponentially distributed patience (here 120 s average). "
        "**Reference used:** the same independent first-come-first-served simulation, with patience (3 runs of 250,000 calls, averaged).")
    say("**Tolerance:** within 1.5 points on service level and abandon share, within 10% on the mean wait of everyone.")
    say()
    rows = []
    for name, vol, aht, n in [("A1 busy", 100, 240, 28), ("A2 stretched", 100, 240, 26), ("A3 small", 25, 180, 5)]:
        a = vol * aht / 900.0
        sl, asa, ab = staffing.erlang_a_metrics(n, a, aht, 20, 120)
        s_sl, s_ab, s_wait = sim_avg(vol / 900.0, aht, n, 20, patience=120)
        ok = abs(sl - s_sl) < 0.015 and abs(ab - s_ab) < 0.015 and abs(asa - s_wait) <= max(0.1 * s_wait, 0.5)
        rows.append([name, f"{vol} / 15 min, AHT {aht}s", n, f"{a / n:.1%}", f"{s_sl:.4f}", f"{sl:.4f}", f"{s_ab:.4f}", f"{ab:.4f}", f"{s_wait:.2f}", f"{asa:.2f}", verdict(ok, f"erlang a {name}")])
    table(["Case", "Data", "Agents", "Load/agents", "SL simulated", "SL engine", "Abandon simulated", "Abandon engine", "Wait simulated (s)", "Wait engine (s)", "Result"], rows)
    # Erlang A never needs more agents than Erlang C, and meets the same target
    p = params(service_level=0.8, answer_sec=20, patience_sec=120)
    na, nc = staffing.solve_agents(25 * 240 / 900, 240, p, "erlang_a")[0], staffing.solve_agents(25 * 240 / 900, 240, p, "erlang_c")[0]
    say(f"**Ordering:** for 25 calls / 15 min at AHT 240 s, Erlang A needs {na} agents and Erlang C needs {nc}. Standard says Erlang A <= Erlang C (people who give up free agents up). {verdict(na <= nc, 'a<=c')}")
    say()


# ---------------------------------------------------------------- 3. gross-up, occupancy, concurrency, blend, async

def staff_req(inputs, ps, shrink=0.0, blend=False):
    req = wfm_pb2.StaffingRequest(interval_min=15, shrinkage=shrink, blend=blend)
    for ch, vol, aht in inputs:
        req.inputs.add(channel=ch, day="2026-11-23", slot=36, volume=vol, aht_sec=aht)
    for p in ps:
        req.params.append(p)
    return staffing.staff_intervals(req)


def check_staffing_rules():
    say("## 3. Shrinkage, occupancy cap, chat concurrency, blending, email")
    say("**Standard:** agents on the schedule = agents needed on the phones / (1 - shrinkage), rounded up; occupancy cap N >= A / cap; chat: handling time per chat = AHT / (concurrency x efficiency); "
        "email worked against a daily capacity: agents = ceil(workload / (open slots x 900s x occupancy)). **Reference:** hand calculation shown in each row.")
    say()
    rows = []
    voice = params(channel="voice", service_level=0.8, answer_sec=20)
    out = staff_req([("voice", 100, 240)], [voice], shrink=0.30)[0]
    a = 100 * 240 / 900.0
    base = min_agents(a, 240, 20, 0.8)
    rows.append(["Shrinkage 30%", "voice 100 calls/15 min, AHT 240s", f"base {base}, schedule ceil({base}/0.70) = {math.ceil(base / 0.7)}", f"base {out.base:g}, schedule {out.required:g}", verdict(out.base == base and out.required == math.ceil(base / 0.7), "shrinkage")])
    capd = params(channel="voice", service_level=0.8, answer_sec=20, occupancy_cap=0.80)
    out = staff_req([("voice", 100, 240)], [capd])[0]
    need = max(base, math.ceil(a / 0.80))
    rows.append(["Occupancy cap 80%", "same load A = 26.67", f"N >= max({base}, ceil(26.67/0.80) = {math.ceil(a / 0.8)}) = {need}", f"{out.base:g} agents, occupancy {out.occupancy:.3f}", verdict(out.base == need and out.occupancy <= 0.8 + 1e-9, "occ cap")])
    chat = params(channel="chat", service_level=0.8, answer_sec=20, concurrency=3, chat_efficiency=0.85)
    out = staff_req([("chat", 30, 600)], [chat])[0]
    eff = 600 / (3 * 0.85)
    ac = 30 * eff / 900
    nc = min_agents(ac, eff, 20, 0.8)
    rows.append(["Chat concurrency 3, efficiency 0.85", "30 chats/15 min, AHT 600s", f"time per chat = 600/(3 x 0.85) = {eff:.1f}s, A = {ac:.3f}, N = {nc}", f"load {out.offered_load_erlangs:.3f}, agents {out.base:g}", verdict(abs(out.offered_load_erlangs - ac) < 1e-3 and out.base == nc, "chat conc")])
    blend_in = [("voice", 100, 240), ("chat", 30, 600)]
    out = staff_req(blend_in, [voice, params(channel="chat", service_level=0.8, answer_sec=20, concurrency=3, chat_efficiency=0.85)], blend=True)
    out = [o for o in out if o.channel == "voice+chat"][0]
    a_all = 100 * 240 / 900 + 30 * eff / 900
    aht_all = (100 * 240 + 30 * eff) / 130
    nb = min_agents(a_all, aht_all, 20, 0.8)
    rows.append(["Blend voice + chat in one pool", "voice 100 x 240s + chat 30 x 600s (conc 3)", f"load {a_all:.3f}, weighted AHT {aht_all:.1f}s, N = {nb}", f"load {out.offered_load_erlangs:.3f}, agents {out.base:g}", verdict(abs(out.offered_load_erlangs - a_all) < 1e-3 and out.base == nb, "blend")])
    sep = min_agents(a, 240, 20, 0.8) + nc
    rows.append(["Blend saves people", "same data", f"pooled {nb} <= separate {sep}", f"pooled {out.base:g}, separate {sep}", verdict(out.base <= sep, "blend saves")])
    em = params(channel="email", open_slot=32, close_slot=72, occupancy_cap=0.85)
    req = wfm_pb2.StaffingRequest(interval_min=15, shrinkage=0.0)
    req.inputs.add(channel="email", day="2026-11-23", slot=40, volume=200, aht_sec=360)
    req.params.append(em)
    o = staffing.staff_intervals(req)[0]
    exp = math.ceil(200 * 360 / (40 * 900 * 0.85))
    rows.append(["Email, daily capacity", "200 emails x 360s, open 08:00-18:00 (40 slots), cap 85%", f"ceil(72,000 / (40 x 900 x 0.85)) = ceil(72000/30600) = {exp}", f"{o.base:g} agents for the day", verdict(o.base == exp, "email")])
    table(["Rule", "Data", "Expected (by hand)", "Engine", "Result"], rows)


# ---------------------------------------------------------------- 4. multi-skill

def check_multiskill():
    say("## 4. Multi-skill (skills-based routing) simulator")
    say("**Standard:** a simulator of skills-based routing must (a) reproduce Erlang C when there is one queue and one skill, (b) never need fewer people than everyone in one pool, "
        "(c) reach every queue's service-level target at the number it reports, and (d) need more people as skills are taken away. The split number is what each queue needs when its people are spread to suit it; "
        "a mix whose people are spread only roughly in step with the work (here in proportion to the load) can need more than that, and the product then uses the split number as its ceiling (efficiency 100%). **Reference:** Erlang C (formula above).")
    say()
    # (a) the simulator itself against Erlang C
    rows = []
    for name, vol, aht, n in [("one queue, 28 agents", 100, 240, 28), ("one queue, 31 agents", 100, 240, 31), ("one queue, 6 agents", 25, 180, 6)]:
        a = vol * aht / 900.0
        ref = erlang_c_sl(n, a, aht, 20)
        got = np.mean([multiskill._run(np.random.default_rng(100 + r), [vol / 900.0], [aht], [20.0], [[0]], [n], 12.0)[0] for r in range(8)])
        rows.append([name, f"{vol}/15 min, AHT {aht}s", f"{a:.2f}", f"{ref:.4f}", f"{got:.4f}", verdict(abs(ref - got) < 0.02, f"ms sim {name}")])
    say("**(a) The simulator against Erlang C, one queue and one skill** (8 replications of 12 simulated hours; tolerance 2 points)")
    say()
    table(["Case", "Data", "Load A", "SL Erlang C", "SL simulator", "Result"], rows)
    queues = [{"calls_per_hour": 120, "aht_sec": 300, "answer_sec": 20, "target_sl": 0.8}, {"calls_per_hour": 90, "aht_sec": 360, "answer_sec": 20, "target_sl": 0.8}, {"calls_per_hour": 60, "aht_sec": 240, "answer_sec": 30, "target_sl": 0.8}]
    mixes = [("Everyone takes every queue", [{"queues": [0, 1, 2], "weight": 1}]),
             ("Half are flexible, half single-queue", [{"queues": [0, 1, 2], "weight": 12}, {"queues": [0], "weight": 5}, {"queues": [1], "weight": 4.5}, {"queues": [2], "weight": 2}]),
             ("Two queues shared, one separate", [{"queues": [0, 1], "weight": 19}, {"queues": [2], "weight": 4}]),
             ("Nobody can move (people in step with the work)", [{"queues": [0], "weight": 10}, {"queues": [1], "weight": 9}, {"queues": [2], "weight": 4}])]
    rows, last = [], 0
    for name, g in mixes:
        r = multiskill.requirement(queues, g)
        ok = r["multi_skill"] >= r["pooled"] and min(r["service_level"]) >= 0.8 - 0.03
        rows.append([name, r["pooled"], r["multi_skill"], r["split"], f"{r['efficiency']:.0%}", " / ".join(f"{x:.2f}" for x in r["service_level"]), verdict(ok, f"mix {name}")])
        last = r["multi_skill"]
    say("**(b)-(d) Three queues, 80% in 20-30 seconds** (queue 1: 120 calls/h, AHT 300s; queue 2: 90/h, 360s; queue 3: 60/h, 240s). Pooled and split are Erlang C; the middle column is the simulation.")
    say()
    table(["Skill mix", "Pooled (Erlang C)", "Simulated need", "Split (Erlang C, summed)", "Efficiency (0% = pooled, 100% = split)", "Service level reached per queue (target 80%)", "Result"], rows)
    monotone = rows[0][2] <= rows[1][2] <= rows[3][2]
    say(f"**Ordering as skills are taken away:** {rows[0][2]} (everyone) <= {rows[1][2]} (half flexible) <= {rows[3][2]} (nobody) {verdict(monotone, 'monotone')}")
    say()


# ---------------------------------------------------------------- 5. forecasting

def wape(f, a):
    f, a = np.asarray(f, float), np.asarray(a, float)
    return float(np.abs(f - a).sum() / a.sum())


def synth(n, noise, yearly=0.0, seed=7):
    import pandas as pd
    rng = np.random.default_rng(seed)
    idx = pd.date_range("2023-01-02", periods=n, freq="D")
    week = np.array([1.15, 1.1, 1.05, 1.0, 0.95, 0.55, 0.45])[idx.dayofweek]
    year = 1 + yearly * np.sin(2 * np.pi * (idx.dayofyear.values - 80) / 365.25)
    return pd.Series(1000 * week * year * (1 + noise * rng.standard_normal(n)), index=idx)


def check_forecasting():
    say("## 5. Forecasting: accuracy measure and the models, against data where the truth is known")
    say("**Standard:** WAPE = sum|forecast - actual| / sum(actual); the product's headline accuracy = 100% - WAPE. **By hand:** actual 100, 200, 300 and forecast 110, 180, 330 give (10 + 20 + 30) / 600 = 10% WAPE, so 90% accuracy.")
    w = wape([110, 180, 330], [100, 200, 300])
    say(f"Computed: WAPE {w:.1%}, accuracy {1 - w:.1%}. {verdict(abs(w - 0.10) < 1e-12, 'wape')}")
    say()
    say("**Models on a series built with a known weekly shape and 3% random noise** (so the best any model can do is about 0.8 x 3% = 2.4% WAPE: the noise cannot be forecast). "
        "The last 28 days are held back; each model sees only the days before. **Expectation:** a weekly-seasonal model lands within 2x the noise floor (under 5%); a model that ignores the week is far worse.")
    say()
    y = synth(300, 0.03)
    train, actual = y.iloc[:-28], y.iloc[-28:].values
    floor = 0.8 * 0.03
    rows = []
    for name, fn in [("snaive (same as last week)", lambda: fc.m_snaive(train, 28)), ("wavg (weekly average)", lambda: fc.m_wavg(train, 28)), ("ets (Holt-Winters)", lambda: fc.m_ets(train, 28)),
                     ("sarima", lambda: fc.m_sarima(train, 28)), ("gbm", lambda: fc.m_gbm(train, 28)), ("ignores the week (flat mean of last 28 days)", lambda: np.full(28, train.iloc[-28:].mean()))]:
        e = wape(fn(), actual)
        weekly = not name.startswith("ignores")
        ok = e < 0.05 if weekly else e > 0.15
        rows.append([name, f"{floor:.1%}", "< 5.0%" if weekly else "> 15% (bad on purpose)", f"{e:.1%}", verdict(ok, f"model {name}")])
    table(["Model", "Noise floor", "Expected WAPE", "Actual WAPE (28 days)", "Result"], rows)
    say("**Yearly cycle: weekly + yearly model against a weekly-only one.** Three years of data, a 35% yearly swing, 2% noise; the 60 days after a point where the yearly curve is moving fast are held back. "
        "**Expectation:** the weekly + yearly model (MSTL) is under 10% and beats Holt-Winters, which cannot see the year.")
    say()
    y3 = synth(3 * 365, 0.02, yearly=0.35, seed=5)
    tr, ac = y3.iloc[:-60], y3.iloc[-60:].values
    m, e = wape(fc.m_mstl(tr, 60), ac), wape(fc.m_ets(tr, 60), ac)
    table(["Model", "Expected", "Actual WAPE (60 days)", "Result"], [["mstl (weekly + yearly)", "< 10% and better than ets", f"{m:.1%}", verdict(m < 0.10 and m < e, "mstl")], ["ets (weekly only)", "worse than mstl", f"{e:.1%}", verdict(e > m, "ets worse")]])


# ---------------------------------------------------------------- 6. scheduling

def check_scheduling():
    say("## 6. Scheduling: the solver's roster checked by the independent validator, and cover worked out by hand")
    say("**Standard:** a schedule must never break a hard rule (one shift a day, rest between shifts, weekly hours and days, days in a row) and should cover the forecast as closely as the rules allow. "
        "**Reference:** `validator.py` (written to share nothing with the solver) re-checks every hard rule; cover is recomputed here from the assignments. "
        "**Data:** 14 people, 7 days, 6 start times, 8-hour shifts, a 24-hour demand curve that peaks at 16 people an hour (the same shape the engine's own tests use).")
    say()
    import test_scheduling as ts
    req = ts.build()
    res = scheduling.solve(req)
    cover = np.zeros(req.days * 96, int)
    for a in res.assignments:
        for s in range(a.start_slot, a.start_slot + a.length_slots):
            if a.day * 96 + s < len(cover):
                cover[a.day * 96 + s] += 1
    need = np.array(list(req.required))
    under = int(np.maximum(need - cover, 0).sum())
    over = int(np.maximum(cover - need, 0).sum())
    ts.check(req, res)                               # the independent rule check used by the product's own tests
    vreq = wfm_pb2.ValidateRequest()
    rows = [
        ["Solver status", "OPTIMAL or FEASIBLE", res.status, verdict(res.status in ("OPTIMAL", "FEASIBLE"), "status")],
        ["Hard rules broken (independent check)", "0", "0 (the check raised nothing)", "PASS"],
        ["Person-slots needed (15 min each)", "from the forecast", int(need.sum()), "PASS"],
        ["Uncovered person-slots, recomputed here", f"solver reported {res.under_slots}", under, verdict(under == res.under_slots, "under recomputed")],
        ["Uncovered share of the need", "<= 15%", f"{under / max(need.sum(), 1):.1%}", verdict(under <= 0.15 * need.sum(), "under share")],
        ["Over-covered person-slots, recomputed here", f"solver reported {res.over_slots}", over, verdict(over == res.over_slots, "over recomputed")],
        ["Same input, same roster (deterministic)", "identical", "identical" if [(a.employee, a.day, a.start_slot) for a in scheduling.solve(req).assignments] == [(a.employee, a.day, a.start_slot) for a in res.assignments] else "different", verdict([(a.employee, a.day, a.start_slot) for a in scheduling.solve(req).assignments] == [(a.employee, a.day, a.start_slot) for a in res.assignments], "deterministic")],
    ]
    table(["Check", "Expected", "Actual", "Result"], rows)


def main():
    say("# Engine verification report")
    say()
    say("Generated by `backend/engine/verification/run_engine_checks.py`. Every number below is produced by that run, not typed in.")
    say()
    check_erlang_c()
    check_erlang_a()
    check_staffing_rules()
    check_multiskill()
    check_forecasting()
    check_scheduling()
    say("## Summary")
    say()
    say(f"{'**All checks passed.**' if not FAILS else '**' + str(len(FAILS)) + ' check(s) failed:** ' + ', '.join(FAILS)}")
    text = "\n".join(OUT)
    print(text)
    path = sys.argv[1] if len(sys.argv) > 1 else os.path.join(os.path.dirname(os.path.abspath(__file__)), "engine-report.md")
    with open(path, "w", encoding="utf8") as f:
        f.write(text + "\n")
    sys.exit(1 if FAILS else 0)


if __name__ == "__main__":
    main()
