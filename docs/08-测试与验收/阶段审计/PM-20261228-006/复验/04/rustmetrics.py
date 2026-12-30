"""Collect structure of tracked Rust source, not test pass rates."""
import json, subprocess
from pathlib import Path
from collections import Counter
from tree_sitter import Language, Parser
import tree_sitter_rust
p=Parser(Language(tree_sitter_rust.language()))
files,functions,similar,seen=[],[],[],{}
def visit(n,scope=None):
 if n.type=='function_item':
  scope={'path':f,'name':n.child_by_field_name('name').text.decode(),'start':n.start_point[0]+1,'size':n.end_point[0]-n.start_point[0]+1,'decisions':0,'propagate':0}
  functions.append(scope)
 if scope:
  scope['propagate']+=n.type=='try_expression'
  scope['decisions']+=n.type in ['if_expression','while_expression','for_expression','loop_expression','match_arm','let_condition'] or n.type=='binary_expression' and n.child_by_field_name('operator').text in [b'&&',b'||']
 for child in n.named_children:visit(child,scope)
for f in subprocess.check_output(['git','ls-files','desktop/crates/']).decode().splitlines():
 if not f.endswith('.rs') or '/src/' not in f: continue
 src=Path(f).read_bytes()
 lines=src.decode().splitlines()
 tree=p.parse(src)
 files.append({'path':f,'lines':len(lines),'parserErrors':tree.root_node.has_error,'unwrap':src.count(b'.unwrap()')})
 visit(tree.root_node)
 rows=[(i+1,l.strip()) for i,l in enumerate(lines) if l.strip() and not l.strip().startswith(('//','use ')) and l.strip() not in ('}',');','},',');')]
 for k in range(len(rows)-11):
  text=' '.join(x[1] for x in rows[k:k+12])
  if len(text)<250:continue
  old=seen.get(text)
  if old and old[0]!=f:similar.append([old,[f,rows[k][0]]])
  else:seen[text]=[f,rows[k][0]]
print(json.dumps(dict(files=sorted(files,key=lambda x:-x['lines']),functions=sorted(functions,key=lambda x:-x['decisions']),similar=similar)))

