"""Pillow 13 reference bytes from synthetic pixels; no application credentials or media."""
import base64
import hashlib
import io
import json
from pathlib import Path
from PIL import Image, features, PngImagePlugin

root = Path(__file__).resolve().parents[2]
cases = []
for width, height, bound in [(17, 13, [1536, 1536]), (211, 97, [100, 100]), (97, 211, [100, 100]), (403, 301, [90, 90]), (111, 703, [120, 96]), (6201, 3707, [1536, 1536])]:
    pixels = bytes(channel for y in range(height) for x in range(width) for channel in ((x*17+y*3)%256, (x*5+y*19)%256, (x*11+y*7)%256))
    image = Image.frombytes('RGB', (width, height), pixels)
    image.thumbnail(tuple(bound))
    encoded = io.BytesIO()
    image.save(encoded, 'JPEG', quality=88)
    cases.append({'width': width, 'height': height, 'bound': bound, 'output_size': list(image.size), 'rgb_sha256': hashlib.sha256(image.tobytes()).hexdigest(), 'jpeg_sha256': hashlib.sha256(encoded.getvalue()).hexdigest(), 'jpeg_base64': base64.b64encode(encoded.getvalue()).decode() if width == 17 else None})
decoded_cases = []
small = Image.frombytes('RGB', (17, 13), bytes(channel for y in range(13) for x in range(17) for channel in ((x*17+y*3)%256, (x*5+y*19)%256, (x*11+y*7)%256)))
for name, image, extension, kwargs in [('rgb', small, 'JPEG', {'quality': 93}), ('progressive', small, 'JPEG', {'quality': 93, 'progressive': True}), ('gray', small.convert('L'), 'JPEG', {}), ('cmyk', small.convert('CMYK'), 'JPEG', {}), ('rgba', small.convert('RGBA'), 'PNG', {}), ('palette', small.convert('P'), 'PNG', {}), ('webp', small, 'WEBP', {}), ('gray16', Image.frombytes('I;16', (17, 13), bytes(range(256)) + bytes(range(186))), 'PNG', {})]:
    stream = io.BytesIO()
    image.save(stream, extension, **kwargs)
    decoded = Image.open(io.BytesIO(stream.getvalue())).convert('RGB')
    normalized = io.BytesIO()
    decoded.save(normalized, 'JPEG', quality=88)
    case = {'name': name, 'input_base64': base64.b64encode(stream.getvalue()).decode(), 'rgb_sha256': hashlib.sha256(decoded.tobytes()).hexdigest(), 'jpeg_sha256': hashlib.sha256(normalized.getvalue()).hexdigest()}
    if name in ('rgb', 'cmyk'):
        ratio = min(1920/decoded.width, 1080/decoded.height)
        fitted = decoded.resize((max(1, round(decoded.width*ratio)), max(1, round(decoded.height*ratio))), Image.Resampling.LANCZOS)
        canvas = Image.new('RGB', (1920,1080), (17,24,24))
        canvas.paste(fitted, ((1920-fitted.width)//2, (1080-fitted.height)//2))
        rendered = io.BytesIO()
        canvas.save(rendered, 'JPEG', quality=90, optimize=True)
        case['cover_sha256'] = hashlib.sha256(rendered.getvalue()).hexdigest()
    decoded_cases.append(case)
comment_cases = []
for kind in ('jpeg', 'png-text', 'png-compressed', 'png-utf8'):
    stream = io.BytesIO()
    if kind == 'jpeg':
        small.save(stream, 'JPEG', comment=b'synthetic-comment-\xff')
    else:
        info = PngImagePlugin.PngInfo()
        if kind == 'png-utf8': info.add_itxt('comment', 'synthetic-comment-\u4e2d\u6587', zip=True)
        else: info.add_text('comment', 'synthetic-comment-\xff', zip=kind=='png-compressed')
        small.save(stream, 'PNG', pnginfo=info)
    decoded = Image.open(io.BytesIO(stream.getvalue())).convert('RGB')
    encoded = io.BytesIO()
    decoded.thumbnail((1536,1536))
    decoded.save(encoded,'JPEG',quality=88)
    comment_cases.append({'name':kind, 'input_base64':base64.b64encode(stream.getvalue()).decode(), 'jpeg_sha256':hashlib.sha256(encoded.getvalue()).hexdigest()})
output = {'pillow': Image.__version__, 'libjpeg_turbo': features.version('libjpeg_turbo'), 'cases': cases, 'decoded': decoded_cases, 'comments':comment_cases}
(root / 'contracts/fixtures/image-compatibility.json').write_text(json.dumps(output, indent=2)+'\n', encoding='utf-8')
print('Synthetic image cases:', len(cases)+len(decoded_cases)+len(comment_cases))
