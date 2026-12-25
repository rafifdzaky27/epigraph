import type { ChapterKind } from '../../src/index';

/**
 * "The Lamp on Gull Rock", an invented novel written for these tests. `ord` counts the prologue and
 * interludes, so it differs from the printed chapter number.
 *
 * `marker` is a phrase that occurs in this chapter only. Spoiler tests search responses and prompts for
 * the markers of unread chapters.
 */
export interface FixtureChapter {
  ord: number;
  kind: ChapterKind;
  number: number | null;
  title: string;
  part: number | null;
  marker: string;
  paragraphs: string[];
}

export const BOOK_TITLE = 'The Lamp on Gull Rock';
export const BOOK_AUTHOR = 'Epigraph Fixtures';
export const SERIES_NAME = 'Harrow Quay';
export const PART_TITLES: Record<number, string> = { 1: 'The Long Ebb', 2: 'The Flood' };

export const chapters: FixtureChapter[] = [
  {
    ord: 0,
    kind: 'prologue',
    number: null,
    title: 'Nine Turns',
    part: null,
    marker: 'tallow smoke',
    paragraphs: [
      'The old keeper of Gull Rock was buried on a Tuesday, and the lighthouse door was locked behind his coffin. Nobody in Harrow Quay had a second key.',
      'That night the lamp burned all the same.',
      'Odile Venn, the harbour master, watched it from her window and counted the turns. Nine, then a pause, then nine again. “The dead keep poor time,” she said to the empty room. “This lamp keeps perfect time.”',
      'A smell of tallow smoke came in over the water. She wrote the hour in her ledger and told no one.',
    ],
  },
  {
    ord: 1,
    kind: 'chapter',
    number: 1,
    title: 'The Ledger',
    part: 1,
    marker: 'horn button',
    paragraphs: [
      'Tessa Venn was thirteen, small for it, with salt-white hair cut short by her own hand. She found the ledger because she was looking for a horn button.',
      'It lay open on her grandmother’s desk. Lamp lit, it said, and then an hour, night after night, all the way down the page. “Who lights it?” Tessa asked.',
      'Odile closed the book. “Nobody you should ask about.” She put the ledger on the high shelf, next to the picture of Isolde.',
      'Isolde was Tessa’s mother. She had drowned off Gull Rock nine winters ago, and in the Venn house her name was only said on that one day of the year.',
    ],
  },
  {
    ord: 2,
    kind: 'chapter',
    number: 2,
    title: 'Low Water',
    part: 1,
    marker: 'quicklime',
    paragraphs: [
      'Gull Rock stands half a mile north of Harrow Quay. At low water you can walk there, if you are quick, over stones as white as quicklime.',
      'Tessa took her brother Pim, who was nine and never quiet. Below the lighthouse they found a stair cut into the rock, going down into black water. The fishermen called it the Drowned Stair and would not anchor near it.',
      'A grey bird sat on the top step. It was as tall as Pim, with a beak like a bent spoon. “Go home,” said Pim, and the bird said, in Pim’s own voice, “Go home.”',
    ],
  },
  {
    ord: 3,
    kind: 'chapter',
    number: 3,
    title: 'The Bird That Answered',
    part: 1,
    marker: 'whelk barrel',
    paragraphs: [
      'Corvin Hale bought salt, sold lanterns, and knew the name of everything. They found him behind a whelk barrel on the quay, counting coins with one eye shut.',
      '“That is a tollbird,” he said. “It keeps the last sound it was given and pays it out later, like a bank. They live a hundred years, and they never invent anything.”',
      '“So whatever it says, somebody said it first,” said Tessa.',
      'Corvin looked at her for a long time. “Your mother asked me the same thing,” he said.',
    ],
  },
  {
    ord: 4,
    kind: 'chapter',
    number: 4,
    title: 'Burnt Leeks',
    part: 1,
    marker: 'burnt leeks',
    paragraphs: [
      'Marten Venn built boats and could not cook. He set the burnt leeks on the table and dared his children to laugh.',
      '“Mother,” he said to Odile, “you have been writing in that book again.” Odile Venn passed her son the salt and did not answer.',
      'Tessa watched them. Pim asked whether their mother had liked leeks. Marten put down his fork. “Isolde liked everything,” he said. “I married a woman who liked everything.” Then he went out to the boat shed and did not come back until dark.',
    ],
  },
  {
    ord: 5,
    kind: 'chapter',
    number: 5,
    title: 'Four Boats',
    part: 1,
    marker: 'tarred rope',
    paragraphs: [
      'The Lamp Watch rowed out at dusk, four boats joined by one tarred rope. Odile stood in the first boat with a horn. Marten rowed the second, close behind her. The third and fourth followed side by side, so that the rope made the shape of a Y.',
      '“If the lamp is lit by hand,” Odile called, “we shall see the hand.”',
      'They saw nothing. When they were a hundred strokes from the rock the lamp went dark, the boats turned for home, and behind them it was lit again.',
      'Tessa had hidden under the nets in the last boat. She was the only one still looking back, and she saw a lantern cross the gallery.',
    ],
  },
  {
    ord: 6,
    kind: 'chapter',
    number: 6,
    title: 'The Drowned Stair',
    part: 1,
    marker: 'seventeenth step',
    paragraphs: [
      'She went alone the second time. The sea had gone out further than usual, and the Drowned Stair was dry to the seventeenth step.',
      'Below that the water lay flat as a plate. Tessa sat down and listened. Something knocked: three slow knocks, from under the stone, where there was nothing but sea.',
      'She knocked back, three times, with a pebble. The knocking stopped at once, as if it had been caught.',
      'The tollbird turned its head to the water and, for the first time, said nothing at all.',
    ],
  },
  {
    ord: 7,
    kind: 'interlude',
    number: 1,
    title: 'Green Wax',
    part: 1,
    marker: 'green wax',
    paragraphs: [
      'Every first Monday, Corvin Hale packed a crate that he entered in no book. Lamp oil, candles, bread, a bottle of ink. He sealed it with green wax and left it on the stones at low water.',
      'By morning the crate was always gone, and there was always payment: one salt lantern, cut so finely that the light came through it pink.',
      'He had never asked who cut them. He had noticed only that the knife was held in the left hand.',
    ],
  },
  {
    ord: 8,
    kind: 'chapter',
    number: 7,
    title: 'The Fishskin Glove',
    part: 2,
    marker: 'fishskin glove',
    paragraphs: [
      'The lighthouse door was not locked. It had never been locked, thought Tessa; it had only been believed to be.',
      'On the last landing stood a figure in a long coat, with a mask of sailcloth and one fishskin glove. The keeper trimmed the wick left-handed, without hurry.',
      '“You should not be here,” said the keeper. The voice was rough, as though it had been stored somewhere damp. “Tell Odile that the lamp is in order.”',
      'So the keeper knew her grandmother’s name.',
    ],
  },
  {
    ord: 9,
    kind: 'chapter',
    number: 8,
    title: 'Slackwater',
    part: 2,
    marker: 'skipping song',
    paragraphs: [
      'Twice a month the sea stands still for an hour. Sailors call it slackwater, and in that hour the tollbird sings.',
      'It sang now, on the rail of the gallery: a skipping song, in a woman’s voice, with the third line wrong. Pim went white. “That is how Mother sang it,” he said. “She always got the third line wrong.”',
      '“You were a baby,” said Tessa. “You cannot know that.” But Pim had heard it from the bird before, last winter, and the winter before that.',
    ],
  },
  {
    ord: 10,
    kind: 'chapter',
    number: 9,
    title: 'Under the Mask',
    part: 2,
    marker: 'silver scar',
    paragraphs: [
      '“Tollbirds never invent anything,” said Tessa on the last landing. “Somebody sang to it this year. Take off the mask.”',
      'The keeper put down the scissors. The sailcloth came away, and beneath it was the face from the high shelf, nine winters older, with a silver scar from ear to chin.',
      '“I did not drown,” said Isolde Venn. “I lit the lamp the night the old man was buried, and every night since. Somebody had to, and I could not come home.”',
      'Tessa had prepared a great many questions. She found that she had lost every one of them.',
    ],
  },
  {
    ord: 11,
    kind: 'chapter',
    number: 10,
    title: 'Unsent Letters',
    part: 2,
    marker: 'biscuit tin',
    paragraphs: [
      'Marten kept them in a biscuit tin under the workbench: nine letters, one for each winter, all addressed to Gull Rock and none of them sent.',
      '“I knew,” he told Tessa. “I saw her at the lamp the first year. She made me swear on you two.”',
      '“Swear what?”',
      '“That I would not ask what she is guarding.” He closed the tin. “So I never asked. I only wrote it down.”',
    ],
  },
  {
    ord: 12,
    kind: 'interlude',
    number: 2,
    title: 'A Torn Page',
    part: 2,
    marker: 'torn page',
    paragraphs: [
      'There was a torn page in the ledger, and Odile Venn had torn it herself.',
      'On it, in her own neat hand, was the hour at which her son’s wife had walked out over the stones, and the hour at which the tide had closed behind her. Beside the second hour she had written: did not look back.',
      'Odile had known for nine winters. She burned the page now, and warmed her hands on it.',
    ],
  },
  {
    ord: 13,
    kind: 'chapter',
    number: 11,
    title: 'Three Knocks',
    part: 2,
    marker: 'iron grating',
    paragraphs: [
      'Isolde led them down the Drowned Stair with a salt lantern. On the last dry step there was an iron grating, and the marks on it had been made from below.',
      '“It knocks three times when the lamp is lit,” she said, “and it does not stop when the lamp is dark. That is all I know, and I have listened for nine winters.”',
      'Pim held up one finger. From under the grating came three slow knocks, and then, for the first time, a fourth.',
    ],
  },
  {
    ord: 14,
    kind: 'chapter',
    number: 12,
    title: 'The Lamp Goes Out',
    part: 2,
    marker: 'cold wick',
    paragraphs: [
      'They rowed home together, five in one boat, and nobody in Harrow Quay slept, because for the first night in living memory the lamp stayed dark.',
      'Isolde sat between her children. She smelled of oil. Now and then she touched the cold wick in her pocket, the way another woman might touch a ring.',
      'Behind them, on the Drowned Stair, the tollbird opened its beak and paid out the last sound it had been given: four knocks, slow and patient, over the flat black water.',
    ],
  },
];

export const chapterText = (chapter: FixtureChapter): string => chapter.paragraphs.join('\n\n');
