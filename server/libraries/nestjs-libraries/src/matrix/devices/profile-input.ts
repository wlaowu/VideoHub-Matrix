import { fail, validText, validName } from './proof';
import { nameParts } from './name';

type Body = Record<string, unknown>;
const deviceKeys = ['machineName', 'platform', 'architecture', 'clientVersion', 'environment'];
function exact(value: unknown, keys: string[]): value is Body {
  return (
    value !== null &&
    typeof value === 'object' &&
    !Array.isArray(value) &&
    Object.keys(value).length === keys.length &&
    keys.every((k) => Object.prototype.hasOwnProperty.call(value, k))
  );
}
function diagnostics(
  { machineName, platform, architecture, clientVersion, environment }: Body,
  code = 'INVALID_INPUT',
) {
  if (
    (machineName !== null && !validName(machineName)) ||
    platform !== 'windows' ||
    (architecture !== 'x64' && architecture !== 'arm64') ||
    !validText(clientVersion, 64) ||
    (environment !== 'development' && environment !== 'staging' && environment !== 'production')
  )
    return fail(400, code);
  return {
    machineName: machineName as string | null,
    platform,
    architecture,
    clientVersion,
    environment,
  };
}
export function applicationProfile(value: unknown, deviceName: string) {
  if (value === undefined) return { displayName: deviceName, displayNameSource: 'AUTO' };
  if (
    !exact(value, ['displayName', 'displayNameSource', ...deviceKeys]) ||
    value.displayName !== deviceName ||
    (value.displayNameSource !== 'AUTO' && value.displayNameSource !== 'USER')
  )
    return fail(400, 'INVALID_PROFILE');
  return {
    ...diagnostics(value, 'INVALID_PROFILE'),
    displayName: nameParts(deviceName, 'INVALID_PROFILE').displayName,
    displayNameSource: value.displayNameSource,
  };
}
export function parseProfile(body: Body) {
  const shape = (keys: string[]): boolean => exact(body, keys);
  if (body?.version !== 1) return fail(400, 'INVALID_INPUT');
  if (shape(['version'])) return { kind: 'read' } as const;
  if (shape(['version', 'device']) && exact(body.device, deviceKeys))
    return { kind: 'device', device: diagnostics(body.device) } as const;
  if (shape(['version', 'displayName', 'profileRevision']))
    return {
      kind: 'rename',
      displayName: body.displayName,
      profileRevision: body.profileRevision,
    } as const;
  return fail(400, 'INVALID_INPUT');
}
