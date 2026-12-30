"""Q10. Independent interval and local-time oracle; never calls any service."""
from datetime import date, datetime as dt, time, timedelta as delta, timezone
import json
from zoneinfo import ZoneInfo
import sys

if not __debug__:
    raise RuntimeError("Run without -O")
UTC = timezone.utc
MIN = delta(minutes=1)
MS = delta(milliseconds=1)

def log(**row):
    print(json.dumps(row, separators=(',', ':')))

def midnight(day, zone):
    return dt.combine(day, time.min, zone).astimezone(UTC)

def candidates(local, zone):
    # Offsets attached to a nonexistent clock reading fail the local round trip.
    values = set()
    for fold in (0, 1):
        instant = local.replace(tzinfo=zone, fold=fold).astimezone(UTC)
        if instant.astimezone(zone).replace(tzinfo=None) == local:
            values.add(instant.isoformat())
    return sorted(values)

def check(name, day_key, hour, expected):
    zone = ZoneInfo(name)
    day = date.fromisoformat(day_key)
    start, end = midnight(day, zone), midnight(day + delta(days=1), zone)
    minutes = (end - start) // MIN
    assert minutes == expected * 60
    ids = set()
    slots = {}
    for n in range(minutes):
        instant = start + n * MIN
        local = instant.astimezone(zone)
        assert local.date() == day and start <= instant < end
        stamp = local.strftime('%Y-%m-%d %H:%M')
        slots.setdefault(stamp, set()).add(local.strftime('%z'))
        assert local.astimezone(UTC) == instant and instant not in ids
        ids.add(instant)
    assert len(ids) == minutes
    # Boundary points include hour/minute/day transitions and the final millisecond.
    points = [start-MS, start, start+MIN-MS, end-MS, end, end+MS]
    for h in range(1, expected):
        tick = start + delta(hours=h)
        points.extend([tick-MS, tick])
    for instant in points:
        day_selected = start <= instant < end
        assert day_selected == (instant.astimezone(zone).date() == day)
        assert sum(start + n*MIN <= instant < start + (n+1)*MIN
                   for n in range(minutes)) == int(day_selected)
    sample = dt.combine(day, time(hour, 30))
    possibilities = candidates(sample, zone)
    assert len(possibilities) == {23:0, 24:1, 25:2}[expected]
    assert len(slots.get(sample.strftime('%Y-%m-%d %H:%M'), set())) == len(possibilities)
    log(zone=name,day=day_key,hours=expected,minutes=minutes,
        start_utc=start.isoformat(),end_exclusive_utc=end.isoformat(),edge_points=len(points),
        sample=sample.strftime('%H:%M'),instants_utc=possibilities,
        duplicate_clock_labels=sum(len(offs) > 1 for offs in slots.values()))
    return minutes,len(points)

tests = [
    ('Asia/Shanghai','2026-03-08',2,24),
    ('Asia/Shanghai','2026-11-01',1,24),
    ('America/New_York','2026-03-08',2,23),
    ('America/New_York','2026-11-01',1,25),
    ('Europe/Berlin','2026-03-29',2,23),
    ('Europe/Berlin','2026-10-25',2,25),
]
samples = [check(*row) for row in tests]
# The viewer can change calendar date, but cannot change the posting instant or channel day.
instant = dt.fromisoformat('2026-11-01T00:30:00+00:00')
channel = ZoneInfo('America/New_York')
for viewer in ('Asia/Shanghai','UTC','Europe/Berlin','America/New_York'):
    viewed = instant.astimezone(ZoneInfo(viewer))
    assert viewed.astimezone(UTC) == instant
    assert viewed.astimezone(channel).date().isoformat() == '2026-10-31'
    log(viewer=viewer,shown=viewed.isoformat(),channel_day='2026-10-31')
log(python=sys.version.split()[0],sample_minutes=sum(s[0] for s in samples),
    edge_points=sum(s[1] for s in samples),status='oracle-only')
