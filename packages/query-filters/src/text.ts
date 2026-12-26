export function normalizeText(value: string, caseSensitive = false, accentSensitive = false): string {
  let text = caseSensitive ? value : value.toLowerCase();
  if (!accentSensitive) text = text.normalize('NFD').replace(/\p{M}/gu, '').replace(/ł/g, 'l').replace(/Ł/g, 'L');
  return text;
}

export function spellingDistance(term: string): number {
  const length = [...term].length;
  return length <= 4 ? 0 : length <= 7 ? 1 : 2;
}
export function withinDistance(a: string, b: string, limit: number): boolean {
  const left = [...a], right = [...b];
  if (Math.abs(left.length - right.length) > limit) return false;
  let previous = Array.from({ length: right.length + 1 }, (_, i) => i);
  for (let i = 1; i <= left.length; i++) {
    const next = [i]; let minimum = i;
    for (let j = 1; j <= right.length; j++) {
      next[j] = Math.min(next[j - 1]! + 1, previous[j]! + 1, previous[j - 1]! + (left[i - 1] === right[j - 1] ? 0 : 1));
      minimum = Math.min(minimum, next[j]!);
    }
    if (minimum > limit) return false;
    previous = next;
  }
  return previous[right.length]! <= limit;
}
export function similarWord(text: string, term: string): string | undefined {
  const limit = spellingDistance(term);
  if (!limit || !/^[\p{L}\p{N}]+$/u.test(term)) return undefined;
  return text.match(/[\p{L}\p{N}]+/gu)?.find(word => withinDistance(term, word, limit));
}
