import { createHash } from 'node:crypto';
import { type IncomingMessage } from 'node:http';
import { parseTree, type Node } from 'jsonc-parser';
import { BadRequestException } from '@nestjs/common';

// JSON.parse collapses duplicate names. Check the original bytes before Express
// normalizes objects. Never attach the raw body or its text to an error.
const defects = new WeakMap<IncomingMessage, Map<number, string> | null>();
export function inspectReceipt(req: IncomingMessage, _res: unknown, buffer: Buffer) {
  const raw = buffer.toString('utf8');
  try {
    const root = parseTree(raw, [], { disallowComments: true });
    if (!root) return;
    const repeated = new Map<number, string>();
    function scan(n: Node, index?: number) {
      if (n.type === 'object') {
        const keys = new Set<string>();
        for (const property of n.children ?? []) {
          const [key, value] = property.children;
          if (keys.has(key.value)) {
            if (index === undefined || key.value !== 'workId') throw Error('duplicate');
            repeated.set(
              index,
              createHash('sha256')
                .update(raw.slice(n.offset, n.offset + n.length))
                .digest('hex'),
            );
          }
          keys.add(key.value);
          if (n === root && key.value === 'items' && value.type === 'array')
            value.children.forEach((item, i) => scan(item, i));
          else scan(value);
        }
      } else if (n.type === 'array') for (const child of n.children ?? []) scan(child);
    }
    scan(root);
    if (repeated.size) defects.set(req, repeated);
  } catch {
    defects.set(req, null);
  }
}
export function receiptIssues(req: IncomingMessage) {
  const result = defects.get(req);
  if (result === null) throw new BadRequestException({ version: 1, code: 'INVALID_INPUT' });
  return result;
}
