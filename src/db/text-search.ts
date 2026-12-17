// Reuse the same field order in full-text lookup, graph results and suggestions.
// Only static column names go into SQL. The term is always a bound parameter.
export const matchFields = [
  "direct", "selectedChunk", "title", "entity", "keywords", "summary", "content", "heading", "chunk", "raw"
] as const;

export function textSearch(term: string, param: "$3" | "$4" | "$7") {
  const foldCase = /[a-z]/i.test(term);
  const subscript = /[0-9₀-₉]/u.test(term);
  // Fold the bound search term once. Translating every stored string is
  // expensive on formula queries, and unnecessary for literal Chinese text.
  const variants = subscript
    ? [`translate(${param}, '₀₁₂₃₄₅₆₇₈₉', '0123456789')`, `translate(${param}, '0123456789', '₀₁₂₃₄₅₆₇₈₉')`]
    : [param];
  if (/[0-9]/.test(term) && /[₀-₉]/.test(term)) variants.unshift(param);
  const fold = (field: string) => foldCase ? `lower(${field})` : field;
  const positions = (column: string) => variants.map(value => `strpos(${fold(column)}, ${fold(value)})`);
  const position = (column: string) => `coalesce(${positions(column).map(p => `nullif(${p}, 0)`).join(", ")}, 1)`;
  const has = (column: string) => `(${positions(column).map(p => p + " > 0").join(" or ")})`;
  const fields = {
    event: { 2: "e.title", 4: "array_to_string(e.keywords, chr(10))", 5: "e.summary", 6: "e.content" },
    chunk: { 7: "c.heading", 8: "c.content", 9: "c.raw_content" },
  };
  function rank(kind: keyof typeof fields) {
    return `case ${Object.entries(fields[kind]).map(([n, field]) =>
      `when ${n === "9" ? "c.raw_content is distinct from c.content and " : ""}${has(field)} then ${n}`
    ).join(" ")} end`;
  }
  function excerpt(kind: keyof typeof fields, score: string) {
    const body = `(case ${score} ${Object.entries(fields[kind]).map(([n, field]) =>
      `when ${n} then ${field}`).join(" ")} end)`;
    return `substring(${body} from greatest(1, ${position(body)} - 46) for 196)`;
  }
  const snippet = (column: string) => `substring(${column} from greatest(1, ${position(column)} - 46) for 152)`;
  return { rank, excerpt, has, snippet };
}

export type MentionQuery = {
  projectId?: string;
  documentId?: string;
  term: string;
  kind?: "event" | "chunk" | "entity";
  includeEntities?: boolean;
  page?: number;
};
