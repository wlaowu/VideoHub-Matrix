"""Read only. Workbook audit + synthetic policy examples, not runtime behavior."""
import json
import sys
from pathlib import Path
from zipfile import ZipFile
from xml.etree import ElementTree as ET
from collections import Counter
from datetime import datetime, timezone
from zoneinfo import ZoneInfo

root = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(root / 'scripts/architecture'))
from progress import sheet_cases

def old_cases():
    file = root / 'docs/01-六阶段方案/依据/VideoHub-验收清单-20261225.xlsx'
    cases = {}
    with ZipFile(file) as b:
        strings = [''.join(s.itertext()) for s in ET.fromstring(b.read('xl/sharedStrings.xml'))]
        rows = ET.fromstring(b.read('xl/worksheets/sheet2.xml')).findall('.//{*}row')
        for row in rows[3:]:
            data = {}
            for cell in row.findall('{*}c'):
                v = cell.findtext('{*}v','')
                data[cell.get('r')[0]] = strings[int(v)] if cell.get('t') == 's' else v
            if data.get('A'):
                cases[data['A']] = {key:data[col] for key,col in zip(('name','action','expected','priority'),'DEFB')}
    return cases

def by_stage(cases):
    return {f'{n:02}':[i for i,c in cases.items() if f'{n:02}' in c['stages']] for n in range(1,7)}

def workbook():
    current,old = sheet_cases(),old_cases()
    assert current.keys() == old.keys()
    print('Current status',Counter(c['status'] for c in current.values()),'priority',Counter(c['priority'] for c in current.values()))
    print('Cross-stage count',{k:len(v) for k,v in by_stage(current).items()})
    print('Stage links',sum(len(v) for v in by_stage(current).values()),'unique',len(current))
    for key in ('name','action','expected','priority'):
        changed = [i for i,c in current.items() if old[i][key] != c[key]]
        print('Changed',key,len(changed),','.join(changed))
    for word in ('批准','同意','自动补选范围','撤回','夏令时','跨时区','自动封面','转码失败','水印','已收费','字形','过期'):
        hits = [i for i,c in current.items() if word in c['action']+c['expected']]
        print('Exact keyword',word,','.join(hits) or 'none')
    assert '卡密' in old['T01']['expected'] and '卡密' not in current['T01']['expected']
    assert 'PowerTokens' in current['T31']['expected']
    return current

def model_examples():
    print('Synthetic policy examples only')
    # Same absolute time is not interchangeable with same wall-clock bucket.
    local=ZoneInfo('America/New_York')
    for t,count in [('2026-03-08T02:30',0),('2026-11-01T01:30',2),('2026-12-01T01:30',1)]:
        dt=datetime.fromisoformat(t)
        utc={dt.replace(tzinfo=local,fold=fold).astimezone(timezone.utc) for fold in (0,1)}
        valid=sorted(u.isoformat() for u in utc if u.astimezone(local).replace(tzinfo=None)==dt)
        assert len(valid)==count
        print('wall-clock',t,'valid UTC',valid)
    # One replacement per failed order does not imply one per original slot.
    for cap in ('per failed order','per original slot'):
        orders=['A']
        for _ in range(4):
            if cap=='per original slot' and len(orders)>1:
                break
            orders.append(chr(ord(orders[-1])+1))
        edges=dict(zip(orders,orders[1:]))
        assert len(edges)==len(orders)-1
        print('All failed, same slot, sufficient separate rights, limit',cap,
              'orders','->'.join(orders),'held reservations',len(orders))
    # Two interpretations of eligibility with all other predicates fixed.
    candidates=[dict(locale='zh',script='繁',subject='sweet',format='landscape',duration='60+'),
                dict(locale='zh',script='简',subject='sweet',format='portrait',duration='30–60')]
    drama=dict(locale='zh',subject='sweet',format='portrait',duration='30–60')
    for subset in (('locale','subject'),tuple(drama)):
        matched=[item for item in candidates if all(item[k]==drama[k] for k in subset)]
        chosen=next((c for c in matched if c['script']=='繁'),matched[0])
        later=[c for c in candidates if c['script']==chosen['script'] and all(c[k]==v for k,v in drama.items())]
        print('Eligibility fields',subset,'chosen script',chosen['script'],'compatible recipients later',len(later))

if __name__ == '__main__':
    workbook()
    model_examples()
