"""Multi-skill requirement by simulation: between pooled and split, near pooled when everyone can take everything, near split when nobody can move."""
import multiskill as ms

QUEUES = [
    {"calls_per_hour": 120, "aht_sec": 300, "answer_sec": 20, "target_sl": 0.8},
    {"calls_per_hour": 90, "aht_sec": 360, "answer_sec": 20, "target_sl": 0.8},
    {"calls_per_hour": 60, "aht_sec": 240, "answer_sec": 30, "target_sl": 0.8},
]
SOLO = [{"queues": [0], "weight": 10}, {"queues": [1], "weight": 9}, {"queues": [2], "weight": 4}]      # people in step with the work


def test_everyone_can_take_every_queue_needs_about_the_pooled_number():
    r = ms.requirement(QUEUES, [{"queues": [0, 1, 2], "weight": 1}])
    assert r["pooled"] <= r["multi_skill"] <= r["split"]
    assert r["efficiency"] <= 0.35, r


def test_nobody_can_move_needs_about_the_split_number():
    r = ms.requirement(QUEUES, SOLO)
    assert r["efficiency"] >= 0.8, r
    assert all(x >= 0.8 - 0.03 for x in r["service_level"]), r["service_level"]


def test_a_mix_sits_between_the_two():
    shared = ms.requirement(QUEUES, [{"queues": [0, 1, 2], "weight": 1}])
    mixed = ms.requirement(QUEUES, [{"queues": [0, 1, 2], "weight": 12}] + SOLO)
    alone = ms.requirement(QUEUES, SOLO)
    assert shared["multi_skill"] <= mixed["multi_skill"] <= alone["multi_skill"], (shared, mixed, alone)


def test_the_answer_is_repeatable():
    g = [{"queues": [0, 1], "weight": 2}, {"queues": [2], "weight": 1}]
    assert ms.requirement(QUEUES, g) == ms.requirement(QUEUES, g)


def test_empty_queue_and_bad_input():
    q = [dict(QUEUES[0]), {"calls_per_hour": 0, "aht_sec": 300, "answer_sec": 20, "target_sl": 0.8}]
    r = ms.requirement(q, [{"queues": [0, 1], "weight": 1}])
    assert r["split"] == r["pooled"] == r["multi_skill"] and r["efficiency"] == 0.0
    for bad in ([{"queues": [5], "weight": 1}], []):
        try:
            ms.requirement(QUEUES, bad)
        except ValueError:
            continue
        raise AssertionError("bad skill groups were accepted")


def test_the_engine_call_returns_the_same_numbers():
    """Through the gRPC handler (a stand-in context): the request is turned into the simulation's input and the answer into the response."""
    import grpc
    import server
    import wfm_pb2

    class Ctx:
        def time_remaining(self):
            return None

        def abort(self, code, msg):
            raise RuntimeError(f"{code}: {msg}")

        def invocation_metadata(self):
            return ()

    req = wfm_pb2.MultiSkillRequest(
        queues=[wfm_pb2.MsQueue(calls_per_hour=q["calls_per_hour"], aht_sec=q["aht_sec"], answer_sec=q["answer_sec"], target_sl=q["target_sl"]) for q in QUEUES],
        groups=[wfm_pb2.MsGroup(queues=[0, 1, 2], weight=1)], seed=11)
    out = server.Engine().MultiSkill(req, Ctx())
    direct = ms.requirement(QUEUES, [{"queues": [0, 1, 2], "weight": 1}], seed=11)
    assert (out.split, out.pooled, out.multi_skill) == (direct["split"], direct["pooled"], direct["multi_skill"])
    assert abs(out.efficiency - direct["efficiency"]) < 1e-9 and len(out.service_level) == 3
    bad = wfm_pb2.MultiSkillRequest(queues=req.queues, groups=[wfm_pb2.MsGroup(queues=[9], weight=1)])
    try:
        server.Engine().MultiSkill(bad, Ctx())
    except RuntimeError as e:
        assert "INVALID_ARGUMENT" in str(e)
    else:
        raise AssertionError("a skill group naming a queue that does not exist was accepted")
