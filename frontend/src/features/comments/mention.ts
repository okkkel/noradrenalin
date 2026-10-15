/**
 * Finds the active `@mention` token at the caret, if any.
 *
 * Mirrors the backend rule: a mention starts at the beginning of the text or
 * after a non-username character, and the query stops at whitespace.
 */
export function findMentionQuery(
  text: string,
  caret: number,
): { start: number; query: string } | null {
  const upToCaret = text.slice(0, caret);
  const at = upToCaret.lastIndexOf('@');
  if (at < 0) return null;

  const before = at === 0 ? '' : upToCaret[at - 1];
  if (before && /[\p{L}\p{N}._-]/u.test(before)) return null;

  const query = upToCaret.slice(at + 1);
  if (/[\s@]/.test(query)) return null;
  return { start: at, query };
}
