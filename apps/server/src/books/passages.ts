/** Long enough to hold the context of a sentence, short enough to send many of them with a question. */
const PASSAGE_LENGTH = 900;
/** Some books set a whole chapter as one paragraph. A passage of that length would never fit into a question. */
const MAX_PARAGRAPH_LENGTH = 3 * PASSAGE_LENGTH;

/** Cuts an overlong paragraph after a line, a sentence or a word, whichever is found first. */
function* pieces(paragraph: string): Generator<string> {
  let rest = paragraph;
  while (rest.length > MAX_PARAGRAPH_LENGTH) {
    const start = rest.slice(0, PASSAGE_LENGTH);
    const sentence = Math.max(...['. ', '! ', '? ', '” ', '" '].map((end) => start.lastIndexOf(end)));
    const ends = [start.lastIndexOf('\n'), sentence, start.lastIndexOf(' ')];
    const length = (ends.find((end) => end > PASSAGE_LENGTH / 3) ?? PASSAGE_LENGTH - 1) + 1;
    yield rest.slice(0, length).trim();
    rest = rest.slice(length);
  }
  yield rest;
}

/** Groups whole paragraphs for the full text search. */
export const toPassages = (text: string): string[] => {
  const passages: string[] = [];
  let current = '';
  for (const paragraph of text.split('\n\n').flatMap((whole) => [...pieces(whole)])) {
    if (current && current.length + paragraph.length > PASSAGE_LENGTH) {
      passages.push(current);
      current = '';
    }
    current = current ? `${current}\n\n${paragraph}` : paragraph;
  }
  if (current) passages.push(current);
  return passages;
};
