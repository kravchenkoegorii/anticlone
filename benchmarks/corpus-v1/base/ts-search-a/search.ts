export type Document = { id: string; title: string; body: string };

export function searchDocuments(items: Document[], query: string, limit = 10): Document[] {
  const needle = query.trim().toLocaleLowerCase();
  if (needle === '') return [];
  const matches: Document[] = [];
  for (const item of items) {
    const haystack = `${item.title}\n${item.body}`.toLocaleLowerCase();
    if (haystack.includes(needle)) matches.push(item);
    if (matches.length === limit) break;
  }
  return matches;
}
