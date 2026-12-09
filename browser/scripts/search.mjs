// FTS5 handles ranking and stemming; only generated quoted phrases enter MATCH.
// Do not interpret user-provided punctuation as FTS syntax.
const stopwords = new Set(
  "a an and are as at be by can do does for from how i in is it of on or should the to use using was what when where which who with would you your".split(
    " ",
  ),
);

export function queryTerms(query) {
  const terms =
    query.toLowerCase().match(/[\p{L}\p{N}]+(?:[._/-][\p{L}\p{N}]+)*/gu) || [];
  const meaningful = terms.filter((t) => !stopwords.has(t));
  return [...new Set(meaningful.length ? meaningful : terms)].slice(0, 40);
}

export function matchExpression(terms, mode) {
  return terms
    .map((term) => '"' + term + '"')
    .join(mode === "any" ? " OR " : " AND ");
}
