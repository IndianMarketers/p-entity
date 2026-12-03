/** Text normalisation and lexical similarity helpers (fallback when embeddings are unavailable). */

const STOP = new Set(
  "a an the of in on at to for and or is are was were be been being do does did i me my we our you your it its this that these those what which who whom how why when where can could should would will shall may might must with without about into from by as than then there here vs versus".split(
    " ",
  ),
);

export function normalizeText(s: string): string {
  return (s ?? "")
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function normalizeName(s: string): string {
  return normalizeText(s).replace(/\b(the|a|an)\b/g, "").replace(/\s+/g, " ").trim();
}

function stem(w: string): string {
  if (w.length > 4 && w.endsWith("ies")) return w.slice(0, -3) + "y";
  if (w.length > 3 && w.endsWith("es") && !w.endsWith("ss")) return w.slice(0, -2);
  if (w.length > 3 && w.endsWith("s") && !w.endsWith("ss")) return w.slice(0, -1);
  if (w.length > 5 && w.endsWith("ing")) return w.slice(0, -3);
  return w;
}

export function tokens(s: string): string[] {
  return normalizeText(s)
    .split(" ")
    .filter((w) => w && !STOP.has(w))
    .map(stem);
}

export function jaccard(a: Iterable<string>, b: Iterable<string>): number {
  const A = new Set(a);
  const B = new Set(b);
  if (A.size === 0 && B.size === 0) return 1;
  let inter = 0;
  for (const x of A) if (B.has(x)) inter++;
  return inter / (A.size + B.size - inter);
}

export function textSimilarity(a: string, b: string): number {
  return jaccard(tokens(a), tokens(b));
}

export function cosine(a: number[], b: number[]): number {
  let dot = 0,
    na = 0,
    nb = 0;
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  if (na === 0 || nb === 0) return 0;
  return dot / (Math.sqrt(na) * Math.sqrt(nb));
}

/** Remove a set of (location) terms from text, used to detect geographic duplicates. */
export function stripTerms(s: string, terms: string[]): string {
  let out = normalizeText(s);
  for (const t of terms) {
    const nt = normalizeText(t);
    if (!nt) continue;
    out = out.replace(new RegExp(`\\b${nt.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "g"), " ");
  }
  return out.replace(/\b(in|at|near|for)\s*$/g, "").replace(/\s+/g, " ").trim();
}

export function padCode(prefix: string, n: number, width = 3): string {
  return `${prefix}${String(n).padStart(width, "0")}`;
}

export function splitList(v: unknown): string[] {
  if (Array.isArray(v)) return v.map((x) => String(x).trim()).filter(Boolean);
  if (v == null) return [];
  return String(v)
    .split(/[;|\n]|,(?![^(]*\))/)
    .map((x) => x.trim())
    .filter(Boolean);
}
