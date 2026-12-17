/**
 * Splits text into overlapping chunks, preferring paragraph and sentence
 * boundaries. Sizes are in characters (~4 chars per token).
 */
export function chunkText(text: string, opts: { size?: number; overlap?: number } = {}): string[] {
  const size = opts.size ?? 1200;
  const overlap = opts.overlap ?? 200;
  const clean = text.replace(/\r\n/g, '\n').replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim();
  if (!clean) return [];
  if (clean.length <= size) return [clean];

  // Break into units no longer than `size`
  const units: string[] = [];
  for (const para of clean.split(/\n\n+/)) {
    if (para.length <= size) { units.push(para); continue; }
    const sentences = para.match(/[^.!?\n]+[.!?]*\s*/g) ?? [para];
    for (const s of sentences) {
      if (s.length <= size) units.push(s.trim());
      else for (let i = 0; i < s.length; i += size) units.push(s.slice(i, i + size));
    }
  }

  const chunks: string[] = [];
  let current = '';
  for (const u of units) {
    if (current && current.length + u.length + 2 > size) {
      chunks.push(current.trim());
      const tail = current.slice(-overlap);
      const cut = tail.search(/\s/);
      current = (cut >= 0 ? tail.slice(cut + 1) : tail) + '\n\n' + u;
    } else {
      current = current ? current + '\n\n' + u : u;
    }
  }
  if (current.trim()) chunks.push(current.trim());
  return chunks;
}
