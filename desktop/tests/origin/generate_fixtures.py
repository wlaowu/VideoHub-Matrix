"""Read the frozen origin to generate synthetic cross-language fixtures, never user data."""
import hashlib
import json
import os
import sys
import threading
from unittest.mock import patch
from pathlib import Path

sys.dont_write_bytecode = True
root = Path(__file__).resolve().parents[2]
origin = Path(os.environ.get('VIDEOBUDDY_ORIGIN_ARCHIVE_DIR') or (root.parents[1] / 'video-publisher-desktop-origin')).resolve()
sys.path[:0] = [str(origin / 'desktop'), str(origin / 'local-ai-service')]
from publisher import providers
from publisher.youtube import YouTube

urls = [
    'https://youtu.be/ABCDEFGHIJK?t=3', 'https://www.youtube.com/watch?v=ABCDEFGHIJK&list=xx',
    'https://www.youtube.com/shorts/ABCDEFGHIJK?x=1', 'https://www.youtube.com/live/ABCDEFGHIJK',
    'https://m.youtube.com/watch?v=&v=ABCDEFGHIJK', 'https://www.bilibili.com/video/BV1abcd/?p=2',
    'https://www.bilibili.com/video/BV1abcd-ignored?p=0002', 'https://www.bilibili.com/video/BV1abcd?p=1',
    'https://b23.tv/example', 'https://www.youtube.com/@example', 'https://www.youtube.com/channel/UCexample',
    'https://www.youtube.com/@example/shorts', 'https://example.test/video', 'http://youtu.be/ABCDEFGHIJK',
    'https://user:password@www.youtube.com/watch?v=ABCDEFGHIJK', 'https://youtube.com:444/watch?v=ABCDEFGHIJK',
    'https://studio.youtube.com/video/ABCDEFGHIJK/edit', 'ABCDEFGHIJK',
    *['https://www.bilibili.com/video/BV1abcd?p=' + page for page in [
        '18446744073709551616', '+2', '%2B2', '0002', '٠٠٢', '０２', '²', '①',
        '0' * 4300, '0' * 4301, '٢A', '٠١', '𝟚',
    ]],
]
def cases(function, values):
    result = []
    for value in values:
        try:
            result.append({'input': value, 'output': function(value)})
        except ValueError:
            result.append({'input': value, 'output': None})
    return result

values = [
    ['https://example.test', 'publisher', 'account-1'], ['https://例子.test', 'publisher', 'user'],
    {'中文': '😀', 'empty': '', 'line': '\n\t\\"', 'float': 12.5},
    [0.0, -0.0, 1.0, 1e-7, 1e-5, 1e-4, 1e15, 1e16, 1e20, 1e21],
    {'b': True, 'a': None, 'number': 9007199254740991},
]
serialization = []
for value in values:
    for compact in (False, True):
        encoded = json.dumps(value, sort_keys=True, **({'separators': (',', ':')} if compact else {}))
        serialization.append({'input': value, 'compact': compact, 'output': encoded, 'sha256': hashlib.sha256(encoded.encode()).hexdigest()})
fixtures = {'source_url': cases(providers.source_url, urls), 'channel_scan_url': cases(providers.channel_scan_url, urls), 'video_id': cases(YouTube.video_id, urls), 'python_json': serialization}
class SyntheticStore:
    def __init__(self, job):
        self.job, self.lock = job, threading.RLock()
    def settings(self):
        return {'text_provider': 'api', 'text_model': 'gpt-6-luna'}
    def get(self, _):
        return self.job
    def update(self, _, **fields):
        self.job.update(fields)

class SyntheticReply:
    status_code = 200
    def json(self):
        return {'output_text': json.dumps({'title': '合成标题', 'description': '合成简介', 'cover_prompt': '合成设计'})}

text_requests = []
for title, facts in [('合成素材😀', '这是一份只用于验证迁移的合成剧情资料，不对应任何真实用户视频或账号内容。'), ('A\nB\t"C', '人工构造的剧情依据，人物甲在寻找遗失的书，人物乙提供线索，两人在书店找到原物。')]:
    job = {'id': 'synthetic', 'name': title, 'facts': facts}
    store = SyntheticStore(job)
    captured = {}
    class SyntheticSession:
        def post(self, url, **kwargs):
            captured.update(url=url, payload=kwargs['json'])
            return SyntheticReply()
    with patch.object(providers, 'ai_api', return_value=(SyntheticSession(), 'https://example.test/ai/v1', {'Authorization': 'Bearer synthetic'})):
        providers.generate_text(store, job)
    text_requests.append({'name': title, 'facts': facts, **captured, 'fingerprint': job['ai_requests']['text']['fingerprint']})
fixtures['text_requests'] = text_requests
output = root / 'contracts/fixtures/publisher-compatibility.json'
output.parent.mkdir(parents=True, exist_ok=True)
output.write_text(json.dumps(fixtures, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
print('Synthetic cases:', sum(map(len, fixtures.values())))
