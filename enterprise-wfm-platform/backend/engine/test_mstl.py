"""Weekly + yearly seasonality (MSTL): learns a yearly cycle from two or more years, is only offered with that much history, and never claims a name it did not run."""
import numpy as np
import pandas as pd

import forecasting as fc


def two_cycle_series(n=3 * 365, level=1000.0, noise=0.02, seed=5):
    rng = np.random.default_rng(seed)
    idx = pd.date_range("2023-01-02", periods=n, freq="D")                   # a Monday
    week = np.array([1.15, 1.1, 1.05, 1.0, 0.95, 0.55, 0.45])[idx.dayofweek]
    year = 1 + 0.35 * np.sin(2 * np.pi * (idx.dayofyear.values - 80) / 365.25)    # a strong yearly swing
    return pd.Series(level * week * year * (1 + noise * rng.standard_normal(n)), index=idx)


def wape(f, a):
    return float(np.abs(f - a).sum() / a.sum())


def test_mstl_beats_a_weekly_only_model_when_the_year_swings():
    y = two_cycle_series()
    train, actual = y.iloc[:-60], y.iloc[-60:].values            # the 60 days after a point where the yearly swing is moving fast
    m = fc.m_mstl(train, 60)
    e = fc.m_ets(train, 60)
    assert m.shape == (60,) and (m >= 0).all()
    assert wape(m, actual) < 0.10, f"MSTL WAPE {wape(m, actual):.3f}"
    assert wape(m, actual) < wape(e, actual), "the yearly cycle should make it better than a weekly-only model"


def test_mstl_keeps_the_weekday_shape():
    y = two_cycle_series()
    f = fc.m_mstl(y.iloc[:-14], 14)
    dow = [(y.index[-14] + pd.Timedelta(days=k)).dayofweek for k in range(14)]
    wk = np.array([f[i] for i, d in enumerate(dow) if d < 5]).mean()
    we = np.array([f[i] for i, d in enumerate(dow) if d >= 5]).mean()
    assert wk > we * 1.5


def test_mstl_needs_two_years_and_is_offered_only_then():
    short = two_cycle_series(n=500)
    assert "mstl" not in fc.candidates(short)
    assert "mstl" in fc.candidates(two_cycle_series())
    assert "two years" in fc.unavailable_reason("mstl", short)
    out = fc.m_mstl(short, 14)                                    # too short: the Holt-Winters numbers, not an error
    assert len(out) == 14 and (out >= 0).all()


def test_mstl_is_not_offered_for_sparse_queues():
    sparse = two_cycle_series() * 0.001
    assert "mstl" not in fc.candidates(sparse)


def test_the_model_can_be_asked_for_by_name():
    y = two_cycle_series()
    cache = {}
    assert len(fc.run_model("mstl", y, 28, set(), cache)) == 28
    assert "mstl" in fc.LABELS
