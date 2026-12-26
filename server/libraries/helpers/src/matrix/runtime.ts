// Shared by the browser, API and worker. Never expose environment values here.
const providers = Object.freeze(['youtube'] as const);

export const matrixRuntime = Object.freeze({
  providers,
  workflowQueue: 'matrix-main',
});

export function isMatrixProvider(value: string): value is (typeof providers)[number] {
  return providers.some((provider) => provider === value);
}
