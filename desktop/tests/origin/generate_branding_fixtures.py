"""Synthetic Pillow and original channel-artwork protocol fixtures; no network or user data."""
import base64
import hashlib
import io
import json
import os
import sys
sys.dont_write_bytecode = True
import tempfile
from pathlib import Path
from unittest.mock import Mock, patch
from PIL import Image, ImageOps

root = Path(__file__).resolve().parents[2]
origin = Path(os.environ.get('VIDEOBUDDY_ORIGIN_ARCHIVE_DIR') or (root.parents[1] / 'video-publisher-desktop-origin')).resolve()
sys.path[:0] = [str(origin / 'desktop'), str(origin / 'local-ai-service')]
from publisher.channel_branding import generate_asset
from publisher.store import Store

images = []
for width, height in [(17, 13), (13, 17), (17, 17), (32, 18), (1601, 901)]:
    pixels = bytes(channel for y in range(height) for x in range(width) for channel in ((x*17+y*3)%256, (x*5+y*19)%256, (x*11+y*7)%256))
    source = Image.frombytes('RGB', (width, height), pixels)
    raw = io.BytesIO(); source.save(raw, 'JPEG', quality=93, comment=b'synthetic-brand-comment')
    decoded = Image.open(io.BytesIO(raw.getvalue())).convert('RGB')
    case = {'width':width, 'height':height, 'input_base64':base64.b64encode(raw.getvalue()).decode()}
    for asset, output in [('avatar',ImageOps.fit(decoded,(800,800),method=Image.Resampling.LANCZOS)),('banner',ImageOps.pad(decoded,(2560,1440),method=Image.Resampling.LANCZOS,color=(17,24,24)))]:
        encoded=io.BytesIO();output.save(encoded,'JPEG',quality=92,optimize=True)
        case[asset+'_sha256']=hashlib.sha256(encoded.getvalue()).hexdigest()
    images.append(case)

requests=[]
with tempfile.TemporaryDirectory() as directory:
    store=Store(Path(directory)/'workspace')
    store.save_settings({'text_provider':'api','image_model':'synthetic-image','output_dir':directory,'channel_branding':{'id':'a'*32,'name':'测试频道 🌿','style':'山水，金色与墨绿','requests':{},'output_dir':directory}})
    connection=Mock()
    def post(url,**kwargs):
        response=Mock(status_code=200);response.json.return_value={'data':[{'b64_json':images[0]['input_base64']}]}
        requests.append({'url':url,'payload':kwargs.get('json') or kwargs['data'],'reference_base64':base64.b64encode(kwargs['files']['image'][1]).decode() if 'files' in kwargs else None})
        return response
    connection.post.side_effect=post
    with patch('publisher.ai_health.ensure_ai'),patch('publisher.providers.ai_api',return_value=(connection,'https://synthetic.example/v1',{})):
        for asset in ['avatar','banner']:
            generate_asset(store,asset)
            requests[-1]['fingerprint']=store.settings()['channel_branding']['requests'][asset]['fingerprint']
    store.db.close()
(root/'contracts/fixtures/branding-compatibility.json').write_text(json.dumps({'images':images,'requests':requests},indent=2)+'\n',encoding='utf-8')
print('Synthetic branding cases:',len(images),'images and',len(requests),'requests')
