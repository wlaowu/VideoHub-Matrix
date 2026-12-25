export function accountInitials(email: string | undefined, length: 1 | 2 = 2) {
  return Array.from((email ?? '').split('@')[0])
    .filter((character) => /[\p{L}\p{N}]/u.test(character))
    .slice(0, length)
    .join('')
    .toLocaleUpperCase('zh-CN');
}
