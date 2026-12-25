// ES2024 implementations in Node 24 support JSON source text access and raw JSON.
// TypeScript 5.9's standard library does not declare these APIs.
interface JSON {
  rawJSON(text: string): object;
  parse(
    text: string,
    reviver: (key: string, value: unknown, context: { source?: string }) => unknown,
  ): unknown;
}
