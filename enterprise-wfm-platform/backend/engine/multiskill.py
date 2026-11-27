"""
How many people a group needs when its agents work several queues (multi-skill), found by playing skills-based routing instead of assuming everyone is shared or nobody is.

The textbook numbers bracket the answer:
  split   every queue staffed on its own (Erlang for each queue, added up): what a fixed allocation behaves like if nobody can move between queues
  pooled  everyone in one pool serving all the work: what you get if every person could take every queue
The truth sits between them and depends on who can take what. Erlang does not model that (it assumes one skill and one queue), which is why the multi-skill products simulate it, and why
a flat percentage split overstates the need. This module does the same, in the open: it plays Poisson arrivals and exponential handling times against a roster of agents with their own skill sets,
routes the way skills-based routing usually does, and searches for the smallest headcount at which every queue meets its own service-level target.

Routing used:
  a call that arrives goes to an idle agent who can take it, preferring the agent with the fewest skills (so flexible people are kept free for where they are needed);
  an agent who becomes free takes, among the queues they can serve, the one whose oldest call has waited longest relative to that queue's answer time.
The result is `efficiency` in 0..1: 0 means the group needs the pooled number, 1 means it needs the split number.
"""
import heapq
from collections import deque

import numpy as np

import staffing

MAX_CALLS_PER_RUN = 12_000       # one replication is thinned to about this many calls: it is a steady-state estimate, not a day
WARMUP = 0.15                    # the first share of each run is thrown away (the system starts empty)
REPLICATIONS = 6
MAX_QUEUES = 12
MAX_GROUPS = 40


def _split_counts(total: int, weights):
    """`total` agents shared out by weight, whole people, largest remainder."""
    w = np.asarray(weights, dtype=float)
    if w.sum() <= 0:
        w = np.ones(len(w))
    raw = total * w / w.sum()
    base = np.floor(raw).astype(int)
    for i in np.argsort(-(raw - base))[: total - int(base.sum())]:
        base[i] += 1
    return base


def _run(rng, rates, aht, answer, groups, counts, hours):
    """One replication. Returns, per queue, the share of calls answered within the queue's answer time."""
    nq = len(rates)
    times, qs, svc = [], [], []
    for q in range(nq):                                   # arrivals: Poisson per queue, merged in time order
        n = rng.poisson(rates[q] * hours * 3600.0)
        if n == 0:
            continue
        times.append(np.sort(rng.uniform(0, hours * 3600.0, n))); qs.append(np.full(n, q)); svc.append(rng.exponential(aht[q], n))
    if not times:
        return [1.0] * nq
    t_all = np.concatenate(times); q_all = np.concatenate(qs); s_all = np.concatenate(svc)
    order = np.argsort(t_all, kind="stable")
    t_all, q_all, s_all = t_all[order], q_all[order], s_all[order]
    warm = hours * 3600.0 * WARMUP

    skills = []                                           # one entry per agent: the queues they can take
    for g, c in zip(groups, counts):
        skills.extend([tuple(g)] * int(c))
    na = len(skills)
    if na == 0:
        return [0.0] * nq
    idle = [True] * na
    idle_heap = [[] for _ in range(nq)]                   # per queue: idle agents who can take it, fewest skills first (lazy deletion)
    for a, sk in enumerate(skills):
        for q in sk:
            heapq.heappush(idle_heap[q], (len(sk), a))
    waiting = [deque() for _ in range(nq)]
    free = []                                             # (time an agent finishes, agent)
    seen = [0] * nq
    ok = [0] * nq

    def take_idle(q):
        h = idle_heap[q]
        while h:
            _, a = h[0]
            if idle[a]:
                return a
            heapq.heappop(h)
        return None

    def go_idle(a):
        idle[a] = True
        for q in skills[a]:
            heapq.heappush(idle_heap[q], (len(skills[a]), a))

    def record(q, arrived, wait):
        if arrived >= warm:
            seen[q] += 1
            if wait <= answer[q]:
                ok[q] += 1

    i, n = 0, len(t_all)
    while i < n or free:
        if free and (i >= n or free[0][0] <= t_all[i]):
            t, a = heapq.heappop(free)
            best, bq = -1.0, -1
            for q in skills[a]:
                if waiting[q]:
                    score = (t - waiting[q][0][0]) / max(answer[q], 1.0)
                    if score > best:
                        best, bq = score, q
            if bq >= 0:
                arrived, s = waiting[bq].popleft()
                record(bq, arrived, t - arrived)
                heapq.heappush(free, (t + s, a))
            else:
                go_idle(a)
        else:
            t, q, s = float(t_all[i]), int(q_all[i]), float(s_all[i])
            i += 1
            a = take_idle(q)
            if a is not None:
                idle[a] = False
                record(q, t, 0.0)
                heapq.heappush(free, (t + s, a))
            else:
                waiting[q].append((t, s))
    for q in range(nq):                                   # calls still waiting when the run ends are counted as not answered in time
        for arrived, _ in waiting[q]:
            if arrived >= warm:
                seen[q] += 1
    return [(ok[q] / seen[q]) if seen[q] else 1.0 for q in range(nq)]


def _meets(rates, aht, answer, target, groups, weights, total, hours, seed):
    counts = _split_counts(total, weights)
    got = np.zeros(len(rates))
    for r in range(REPLICATIONS):
        got += np.array(_run(np.random.default_rng(seed + r), rates, aht, answer, groups, counts, hours))
    got /= REPLICATIONS
    return bool(np.all(got + 1e-9 >= np.asarray(target))), got


def requirement(queues, groups, seed=11):
    """
    queues: [{calls_per_hour, aht_sec, answer_sec, target_sl}] (one per queue)
    groups: [{queues: [index, ...], weight}]  who can take what, and how much of the workforce is like that
    Returns {split, pooled, multi_skill, efficiency, service_level (per queue, at multi_skill)}.
    """
    if not queues or len(queues) > MAX_QUEUES or not groups or len(groups) > MAX_GROUPS:
        raise ValueError(f"between 1 and {MAX_QUEUES} queues and 1 and {MAX_GROUPS} skill groups are needed")
    gq = [list(g["queues"]) for g in groups]
    for g in gq:
        if not g or any(not 0 <= k < len(queues) for k in g):
            raise ValueError("every skill group needs queues that exist")
    live = [q for q in queues if q["calls_per_hour"] > 0]
    if not live:
        return {"split": 0, "pooled": 0, "multi_skill": 0, "efficiency": 0.0, "service_level": [1.0] * len(queues)}
    split = sum(staffing.required_agents(q["calls_per_hour"], int(round(q["aht_sec"])), q["target_sl"], int(q["answer_sec"])) for q in live)
    total_rate = sum(q["calls_per_hour"] for q in live)
    pooled_aht = sum(q["calls_per_hour"] * q["aht_sec"] for q in live) / total_rate
    pooled = staffing.required_agents(total_rate, int(round(pooled_aht)), max(q["target_sl"] for q in live), int(min(q["answer_sec"] for q in live)))
    pooled = min(pooled, split)
    rates = [q["calls_per_hour"] / 3600.0 for q in queues]       # per second
    aht = [float(q["aht_sec"]) for q in queues]
    answer = [float(q["answer_sec"]) for q in queues]
    target = [q["target_sl"] if q["calls_per_hour"] > 0 else 0.0 for q in queues]
    weights = [float(g.get("weight", 1.0)) for g in groups]
    hours = min(24.0, max(2.0, MAX_CALLS_PER_RUN / max(total_rate, 1e-9)))      # long enough to see about MAX_CALLS_PER_RUN calls, 2 to 24 hours
    lo, hi = pooled, split
    ok_hi, sl_hi = _meets(rates, aht, answer, target, gq, weights, hi, hours, seed)
    while not ok_hi and hi < 2 * split:                     # a mix badly matched to the work (too many people on a quiet queue) needs more than each queue on its own: grow until every queue is met
        hi = int(hi * 1.25) + 1
        ok_hi, sl_hi = _meets(rates, aht, answer, target, gq, weights, hi, hours, seed)
    if not ok_hi:
        return {"split": split, "pooled": pooled, "multi_skill": hi, "efficiency": 1.0, "service_level": [round(float(x), 4) for x in sl_hi]}
    if hi > split:                                          # nothing below this can work, so the search below would only look at numbers that are too low
        lo = split
    best_sl = sl_hi
    while lo < hi:
        mid = (lo + hi) // 2
        ok, sl = _meets(rates, aht, answer, target, gq, weights, mid, hours, seed)
        if ok:
            hi, best_sl = mid, sl
        else:
            lo = mid + 1
    span = split - pooled
    eff = 0.0 if span <= 0 else min(1.0, max(0.0, (hi - pooled) / span))
    return {"split": split, "pooled": pooled, "multi_skill": hi, "efficiency": round(eff, 4), "service_level": [round(float(x), 4) for x in best_sl]}
