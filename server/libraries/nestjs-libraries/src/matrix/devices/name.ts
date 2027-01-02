import { createHash } from 'node:crypto';
import { fail, validName } from './proof';

// Preserve human spelling. Only the index key folds width, case and word separators.
export function nameParts(value: unknown, code = 'INVALID_INPUT') {
  if (!validName(value)) return fail(400, code);
  const displayName = value.trim();
  const displayNameKey = displayName.normalize('NFKC').trim().replace(/\s+/gu, ' ').toLowerCase();
  if (!displayNameKey || !/[^\p{Cf}\s]/u.test(displayNameKey)) return fail(400, code);
  return { displayName, displayNameKey };
}

// These were legacy launcher labels, not machine-specific aliases. They must never
// be copied to every workstation as an AUTO display name.
const genericLabels = new Set([
  'Matrix 开发工作站',
  'Windows 工作站',
  'Windows开发工作站',
  '工作站',
]);

// Only AUTO names can be disambiguated. The suffix is not an identity or a credential.
export function automaticName(candidate: string | null, id: string, attempt = 0) {
  const valid = validName(candidate) && !genericLabels.has(candidate.trim());
  if (valid && attempt === 0) return nameParts(candidate);
  const base = valid ? candidate.trim() : '工作站';
  const suffix =
    createHash('sha256').update(id).digest('hex').slice(0, 8) + (attempt > 1 ? '-' + attempt : '');
  return nameParts(
    Array.from(base)
      .slice(0, 79 - suffix.length)
      .join('') +
      '-' +
      suffix,
  );
}
