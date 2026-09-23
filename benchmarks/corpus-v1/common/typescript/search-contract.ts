export type SearchRecord = { id: string; title: string; body: string };
export type Search = (records: SearchRecord[], phrase: string, limit?: number) => SearchRecord[];
