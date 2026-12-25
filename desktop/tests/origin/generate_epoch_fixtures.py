"""Freeze original account expiry parsing using synthetic values only."""
import json
import os
import sys
from pathlib import Path

sys.dont_write_bytecode = True
assert sys.version_info[:2] == (3, 12), 'Current source contract is the documented Python 3.12 runtime'
root = Path(__file__).resolve().parents[2]
origin = Path(os.environ.get('VIDEOBUDDY_ORIGIN_ARCHIVE_DIR') or (root.parents[1] / 'video-publisher-desktop-origin')).resolve()
sys.path[:0] = [str(origin / 'desktop'), str(origin / 'local-ai-service')]
from publisher.platform_account import epoch

dates = ['2026-10-30', '20261030', '2026-W44-5', '2026W445', '2026-W44',
         '2026W44', '2024-02-29', '2025-02-29', '0001-01-01', '9999-12-31']
times = ['01:02:03', '010203', '01:02', '0102', '01', '24:00:00',
         '23:59:60', '01:02:03.123456789', '01:02:03,125', '01.5', '01:02.5']
offsets = ['Z', '+00:00', '-03:30', '+0800', '+08', '+01:02:03.5',
           '+00:00:00.5', '+00:99:99', '+24:00', '', 'z']
values = [date + 'T' + time + offset for date in dates for time in times for offset in offsets]
values += ['2026-10-30' + separator + '01:02:03+00:00' for separator in [' ', 'X', '😀', '\x00', '1', 'Z']]
values += ['2026W441120000+00:00', '2026W4411200+00:00', '2026-W44-120000+00:00',
           '2026-W44-1T00:00:00-00:00:00.000001', '2026-10-30T24:00:00.0000001Z',
           '2026-10-30T01:02:03.Z', '2026-10-30T01:02:03.1xZ',
           '2026-10-30T01:0203Z', '2026-10-30T0102:03Z', '２０２６-10-30T01:02:03Z',
           '2026-10-30T٠١:02:03Z', '2026-10-30T01:02:03+00.5']
cases = []
for value in values:
    try:
        output = epoch(value)
    except ValueError:
        output = None
    cases.append({'input': value, 'output': output})
(root / 'contracts/fixtures/platform-epoch-python312.json').write_text(json.dumps(cases, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
print(f'Original expiry cases: {len(cases)}; accepted: {sum(c["output"] is not None for c in cases)}')
