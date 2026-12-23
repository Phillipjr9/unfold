export type DiffPart = { type: "same" | "added" | "removed"; value: string };

/** Each token is a word plus the whitespace that follows it. */
function tokenize(text: string): string[] {
  return text.match(/\S+\s*/g) ?? [];
}

/**
 * Word-level diff (longest common subsequence). Removed words are always
 * listed before the words that replace them.
 */
export function diffWords(before: string, after: string): DiffPart[] {
  const a = tokenize(before);
  const b = tokenize(after);
  const keysA = a.map((token) => token.trim());
  const keysB = b.map((token) => token.trim());

  const table = Array.from(
    { length: a.length + 1 },
    () => new Array<number>(b.length + 1).fill(0),
  );
  for (let i = a.length - 1; i >= 0; i -= 1) {
    for (let j = b.length - 1; j >= 0; j -= 1) {
      table[i][j] =
        keysA[i] === keysB[j]
          ? table[i + 1][j + 1] + 1
          : Math.max(table[i + 1][j], table[i][j + 1]);
    }
  }

  const parts: DiffPart[] = [];
  let removed = "";
  let added = "";
  const flush = () => {
    if (removed) parts.push({ type: "removed", value: removed });
    if (added) parts.push({ type: "added", value: added });
    removed = "";
    added = "";
  };

  let i = 0;
  let j = 0;
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && keysA[i] === keysB[j]) {
      flush();
      const last = parts[parts.length - 1];
      if (last?.type === "same") last.value += b[j];
      else parts.push({ type: "same", value: b[j] });
      i += 1;
      j += 1;
    } else if (j >= b.length || (i < a.length && table[i + 1][j] >= table[i][j + 1])) {
      removed += a[i];
      i += 1;
    } else {
      added += b[j];
      j += 1;
    }
  }
  flush();
  return parts;
}
