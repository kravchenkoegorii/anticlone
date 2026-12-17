export interface Note {
  key: string;
  heading: string;
  text: string;
}

export const findNotes = (notes: Note[], phrase: string, maximum = 10): Note[] => {
  const normalized = phrase.toLowerCase().trim();
  return notes
    .filter(({ heading, text }) => `${heading} ${text}`.toLowerCase().indexOf(normalized) >= 0)
    .slice(0, normalized.length === 0 ? 0 : maximum);
};
