// JSON.parse's reviver cannot observe duplicate properties. Scan property tokens
// first, decoding escapes so equivalent property names share the same key.
export function parseJson(text: string, integerFields?: ReadonlySet<string>): unknown {
  const scopes: Set<string>[] = [];
  for (const token of text.matchAll(/"(?:[^"\\]|\\.)*"|[[\]{}]/gs)) {
    const word = token[0];
    if (word === '{' || word === '[') {
      if (scopes.length >= 64) throw new Error('JSON_DEPTH');
      scopes.push(new Set());
    } else if (word === '}' || word === ']') {
      scopes.pop();
    } else if (/^\s*:/.test(text.slice(token.index + word.length))) {
      const key: string = JSON.parse(word);
      const keys = scopes.at(-1);
      if (!keys || keys.has(key)) throw new Error('JSON_DUPLICATE_KEY');
      keys.add(key);
    }
  }
  return JSON.parse(text, (key, value, ctx: { source?: string }) => {
    if (
      typeof value === 'number' &&
      integerFields?.has(key) &&
      !/^-?\d{1,19}$/.test(ctx.source ?? '')
    )
      throw new Error('JSON_INT64_REQUIRED');
    if (typeof value === 'number' && !Number.isFinite(value)) throw new Error('JSON_NUMBER_RANGE');
    if (typeof value === 'number' && ctx.source && ctx.source.length > 128)
      throw new Error('JSON_NUMBER_RANGE');
    if (
      typeof value === 'number' &&
      !Number.isSafeInteger(value) &&
      ctx.source &&
      /^-?\d+$/.test(ctx.source)
    )
      return BigInt(ctx.source);
    return value;
  });
}
export function encodeJson(value: unknown): string {
  return JSON.stringify(value, (_key, item) =>
    typeof item === 'bigint' ? JSON.rawJSON(item.toString()) : item,
  );
}
