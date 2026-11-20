"""Helpers shared by the instrument adapters: down-sampling for the browser plots and JSON-safe numbers."""
import math

import numpy as np

PREVIEW_POINTS = 4000


def finite(v, digits=6):
    """A float for JSON: None for NaN / inf, rounded to `digits` significant digits."""
    try:
        v = float(v)
    except (TypeError, ValueError):
        return None
    if not math.isfinite(v):
        return None
    return float(f'{v:.{digits}g}')


def downsample(x, y, n=PREVIEW_POINTS):
    """At most about n points that keep each bucket's minimum and maximum, so narrow peaks stay visible."""
    x = np.asarray(x, float)
    y = np.asarray(y, float)
    if len(x) <= n:
        return x, y
    buckets = max(n // 2, 1)
    edges = np.linspace(0, len(x), buckets + 1).astype(int)
    keep = []
    for a, b in zip(edges[:-1], edges[1:]):
        if b <= a:
            continue
        seg = y[a:b]
        if not np.isfinite(seg).any():
            keep.append(a)
            continue
        i, j = a + int(np.nanargmin(seg)), a + int(np.nanargmax(seg))
        keep += sorted({i, j})
    keep = np.array(keep)
    return x[keep], y[keep]


def trace(x, y, name='', **extra):
    """A plot trace for the browser: {'name', 'x', 'y', ...} with plain lists (NaN -> None)."""
    xs, ys = downsample(x, y)
    return dict(name=name, x=[finite(v, 7) for v in xs], y=[finite(v, 6) for v in ys], **extra)
