/** Same persisted owner fingerprint as the account workspace; never contains a token. */
export async function matchesAccountScope(
  owner: { origin: string; account_id: string; product_id: 'publisher' },
  account: string,
  profile: string,
) {
  if (owner.account_id !== account) return false;
  const identity = JSON.stringify([owner.origin, 'publisher', account]).replace(
    /[\u007f-\uffff]/g,
    (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`,
  );
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(identity));
  return (
    [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('') === profile
  );
}
