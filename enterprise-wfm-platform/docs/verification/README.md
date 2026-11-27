# Verification of the product's calculations

Two scripts re-derive the product's maths from standards and hand calculations and print tables of **data used, what the standard expects, what the product gave, and pass/fail**:

| Script | Report | How to run |
|---|---|---|
| `backend/engine/verification/run_engine_checks.py` | [engine-report.md](engine-report.md) | `cd backend/engine && .venv/Scripts/python.exe verification/run_engine_checks.py` |
| `backend/gateway/verification/run_gateway_checks.ts` | [gateway-report.md](gateway-report.md) | `cd backend/gateway && DATABASE_URL=x JWT_SECRET=0123456789abcdef0123 npx tsx verification/run_gateway_checks.ts` |

## What is covered

- Erlang C: fewest agents, service level, average wait, occupancy, against the textbook formula (exact fractions) and an independent first-come-first-served simulation.
- Erlang A (people who give up): service level, abandon share, wait, against the same simulation with patience; Erlang A needs no more agents than Erlang C.
- Shrinkage gross-up, occupancy cap, chat concurrency, voice + chat blending, email capacity, by hand.
- Multi-skill simulator: reproduces Erlang C for one queue; pooled <= simulated <= split as skills are removed.
- Forecast accuracy (WAPE) by hand; models against series with a known weekly (and yearly) shape and a known noise floor.
- Scheduling: the solver's roster re-checked by the independent validator; cover recomputed from the assignments.
- Capacity planning (absence rate, new-hire ramp, attrition, month-by-month plan), leave planning and vacation bidding, the report builder's SQL safety, the planner assistant's reading of questions, and connector proof states.
- Capacity (workload hours, agent hours, full-time people), hours-not-forecast and minimum windows, allocation rules and checks, allocation adjustment, adherence by interval and by sub-status, schedule coverage, timeline activity filter.

## What is NOT covered (do not read "all passed" as more than this)

- No comparison with another vendor's output: there is no published reference for their multi-skill numbers.
- The allocation adjustment (multi-skill efficiency) is verified for internal consistency and against Erlang C at its limits, not against real customer data.
- Not re-derived here: intraday gap fixer, overtime and pay rules, leave accrual and carry-forward, labour-law packs, daylight-saving handling, solver optimality (only that it obeys the rules and covers sensibly), the LSTM and SARIMA models beyond the accuracy check.
- Everything database-backed (the queries behind allocation checks, staffing windows, the queue-delete alert) is unrun here.
