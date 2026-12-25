import { isIP } from 'node:net';
import { z } from 'zod';

// Go's registration handler accepts a bare net/mail addr-spec whose parsed
// address exactly equals the normalized input. Comments, display names and
// quoted local parts cannot round-trip through that equality check.
function dotAtom(value: string) {
  return (
    value.length > 0 &&
    !value.startsWith('.') &&
    !value.endsWith('.') &&
    !value.includes('..') &&
    !/[\x00-\x20\x7f()<>\[\]:;@,\\"]/u.test(value)
  );
}

export const emailAddress = z
  .string()
  .trim()
  .toLowerCase()
  .refine((value) => {
    if (!value.isWellFormed() || Buffer.byteLength(value) > 254) return false;
    const [local, domain, extra] = value.split('@');
    if (!domain || extra !== undefined || !dotAtom(local)) return false;
    if (domain.startsWith('[') && domain.endsWith(']')) {
      const address = domain.slice(1, -1);
      return !address.includes('%') && isIP(address) !== 0;
    }
    return dotAtom(domain);
  });
