"""Create synthetic signed identities and source-validated request cases; no credentials."""
import sys
sys.dont_write_bytecode = True
import json
import os
import time
from pathlib import Path
import jwt
from cryptography.hazmat.primitives.asymmetric import rsa

root = Path(__file__).resolve().parents[2]
origin = Path(os.environ.get('VIDEOBUDDY_ORIGIN_ARCHIVE_DIR') or (root.parents[1] / 'video-publisher-desktop-origin')).resolve()
sys.path.insert(0, str(origin / 'local-ai-service'))
from local_ai.provider import validate_id_token, prepare_request, ServiceError, ISSUER

key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
public = json.loads(jwt.algorithms.RSAAlgorithm.to_jwk(key.public_key()))
public['kid'] = 'synthetic-key'
jwks = {'keys': [public]}
now = int(time.time())
base = {'iss': ISSUER, 'aud': 'oaiapp_synthetic', 'sub': 'synthetic-person', 'iat': now, 'exp': now+600, 'nonce': 'synthetic-nonce'}
identities = []
for changes in [{}, {'iss': 'https://wrong.example'}, {'aud': 'wrong'}, {'nonce': 'wrong'}, {'sub': 'different'}, {'exp': now-90}, {'iat': now+90}, {'nbf': now+90}, {'aud': ['oaiapp_synthetic', 'second']}, {'aud':['oaiapp_synthetic','second'],'azp':'oaiapp_synthetic'}, {'azp':'wrong'}, {'exp':str(now+600),'iat':str(now)}]:
    token = jwt.encode({**base, **changes}, key, algorithm='RS256', headers={'kid':'synthetic-key'})
    try:
        result = validate_id_token(token, jwks, 'oaiapp_synthetic', nonce='synthetic-nonce', subject='synthetic-person')
        expected = {'claims':result}
    except ServiceError as error:
        expected = {'code':error.code}
    identities.append({'token':token, 'expected':expected})
requests = []
for body in [{'model':'synthetic','input':'你好 🌿'}, {'model':'synthetic','input':'test','store':0}, {'model':'synthetic','input':'test','stream':True}, {'model':'synthetic','input':'test','tools':[]}, {'model':'synthetic','input':'test','store':True}, {'model':'synthetic','input':[{'role':'developer','content':'test','type':'message'}]}, {'model':'synthetic','input':[{'role':'system','content':'test'}]}, {'model':'synthetic','input':'test','stream':1}, {'model':'synthetic','input':[]}, {'model':'synthetic','input':'test','instructions':None}]:
    try: expected = {'body':prepare_request(body)}
    except ServiceError as error: expected = {'code':error.code,'status':error.status}
    requests.append({'input':body,'expected':expected})
target=root/'contracts'/'fixtures'/'local-ai-compatibility.json'
target.write_text(json.dumps({'now':now,'jwks':jwks,'identities':identities,'requests':requests},ensure_ascii=False,indent=2)+'\n',encoding='utf-8')
print(f'{len(identities)} identities and {len(requests)} requests source-validated')
