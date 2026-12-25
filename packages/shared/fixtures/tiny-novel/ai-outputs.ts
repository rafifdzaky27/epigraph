import {
  type AiAnswer,
  type AiCardUpdate,
  type AiDiagramWish,
  type AiMention,
  type AiMysteryUpdate,
  type AiQuote,
  type AiRecap,
  type AiText,
  type CardKind,
  chapterKey,
} from '../../src/index';

/**
 * What a well-behaved AI returns for each chapter. Cards and mysteries are named by exact name or
 * question, because keys like "card-1" depend on the prompt.
 */

export const LAMP_MYSTERY = 'Who lights the lamp on Gull Rock?';
export const KNOCK_MYSTERY = 'What is knocking under the Drowned Stair?';

const at = (ord: number, quote: string): AiQuote => ({ chapter: chapterKey(ord), quote });
const card = (ref: string, phrase = ref): AiMention => ({ phrase, kind: 'card', ref });
const mystery = (phrase: string, ref: string): AiMention => ({ phrase, kind: 'mystery', ref });
const say = (text: string, quotes: AiQuote[], mentions: AiMention[] = []): AiText => ({
  text,
  quotes,
  mentions,
});
const point = (
  title: string,
  text: string,
  quotes: AiQuote[],
  mentions: AiMention[] = [],
  visual: AiRecap['points'][number]['visual'] = null,
): AiRecap['points'][number] => ({ title, ...say(text, quotes, mentions), visual });
const scene = (title: string, text: string, quotes: AiQuote[]): AiRecap['scenes'][number] => ({
  title,
  ...say(text, quotes),
});
const update = (
  kind: CardKind,
  name: string,
  summary: string,
  facts: [text: string, quote: string, visual?: 'visual'][],
  ref: string | null = null,
): AiCardUpdate => ({
  ref,
  name,
  kind,
  aliases: [],
  summary,
  facts: facts.map(([text, quote, visual]) => ({ text, quote, visual: visual === 'visual' })),
});
const clue = (
  question: string,
  cards: string[],
  clues: [text: string, quote: string][],
): AiMysteryUpdate => ({
  ref: null,
  question,
  cards,
  clues: clues.map(([text, quote]) => ({ text, quote })),
});
const recap = (parts: Partial<AiRecap> & Pick<AiRecap, 'summary' | 'points'>): AiRecap => ({
  explained: [],
  missed: [],
  scenes: [],
  cards: [],
  relationships: [],
  mysteries: [],
  proposedAnswers: [],
  suggestedQuestions: [],
  ...parts,
});

const venn = (id: string, label: string, note: string | null = null) => ({ id, label, card: label, note });

const familyTree: AiDiagramWish = {
  type: 'diagram',
  caption: 'The Venn family',
  diagram: {
    type: 'family_tree',
    people: [
      venn('odile', 'Odile Venn', 'harbour master'),
      venn('marten', 'Marten Venn', 'boatbuilder'),
      venn('isolde', 'Isolde Venn'),
      venn('tessa', 'Tessa Venn'),
      venn('pim', 'Pim Venn'),
    ],
    links: [
      {
        kind: 'parent',
        from: 'odile',
        to: 'marten',
        label: null,
        quotes: [at(4, 'Odile Venn passed her son the salt')],
      },
      {
        kind: 'spouse',
        from: 'marten',
        to: 'isolde',
        label: null,
        quotes: [at(4, 'I married a woman who liked everything')],
      },
      {
        kind: 'parent',
        from: 'isolde',
        to: 'tessa',
        label: null,
        quotes: [at(1, 'Isolde was Tessa’s mother')],
      },
      {
        kind: 'parent',
        from: 'marten',
        to: 'tessa',
        label: null,
        quotes: [at(4, 'dared his children to laugh')],
      },
      {
        kind: 'parent',
        from: 'marten',
        to: 'pim',
        label: null,
        quotes: [at(4, 'dared his children to laugh')],
      },
      {
        kind: 'sibling',
        from: 'pim',
        to: 'tessa',
        label: null,
        quotes: [at(2, 'Tessa took her brother Pim')],
      },
    ],
    unknown: ['Who Marten’s father was'],
  },
};

/** Recap outputs by `ord`. */
export const recapOutputs: Record<number, AiRecap> = {
  0: recap({
    summary: 'The keeper of Gull Rock is buried and his door is locked, but the lamp burns that same night.',
    points: [
      point(
        'The keeper is buried and the door is locked',
        'The old keeper of Gull Rock is buried and the lighthouse is locked behind him. No one in the town has another key.',
        [at(0, 'Nobody in Harrow Quay had a second key')],
        [card('Gull Rock')],
      ),
      point(
        'The lamp burns without a keeper',
        'The lamp burns anyway, turning nine times with perfect timing. Odile Venn sees it and keeps it to herself.',
        [
          at(0, 'Nine, then a pause, then nine again'),
          at(0, 'She wrote the hour in her ledger and told no one'),
        ],
        [card('Odile Venn'), mystery('The lamp burns anyway', LAMP_MYSTERY)],
      ),
    ],
    missed: [
      say('Odile smells tallow smoke, so someone is burning something by hand out there.', [
        at(0, 'A smell of tallow smoke came in over the water'),
      ]),
    ],
    scenes: [
      scene('At the window', 'Odile counts the turns of the lamp and writes the hour in her ledger.', [
        at(0, 'watched it from her window and counted the turns'),
      ]),
    ],
    cards: [
      update(
        'character',
        'Odile Venn',
        'The harbour master of Harrow Quay. She records the lamp in secret.',
        [
          ['She is the harbour master.', 'Odile Venn, the harbour master'],
          ['She writes down when the lamp is lit.', 'She wrote the hour in her ledger'],
        ],
      ),
      update('place', 'Gull Rock', 'The rock with the lighthouse, off Harrow Quay.', [
        [
          'Its lighthouse was locked after the old keeper died.',
          'the lighthouse door was locked behind his coffin',
        ],
      ]),
    ],
    mysteries: [
      clue(
        LAMP_MYSTERY,
        ['Gull Rock'],
        [['The lamp was lit on the night of the funeral.', 'That night the lamp burned all the same']],
      ),
    ],
    suggestedQuestions: ['Why does the burning lamp surprise the town?'],
  }),
  1: recap({
    summary: 'Tessa finds her grandmother’s secret ledger of the lamp, and we hear that her mother drowned.',
    points: [
      point(
        'Tessa finds the ledger',
        'Tessa Venn finds a ledger in which her grandmother has noted the lamp every night. Odile refuses to explain it.',
        [
          at(1, 'Lamp lit, it said, and then an hour, night after night'),
          at(1, 'Nobody you should ask about'),
        ],
        [card('Tessa Venn'), card('Odile Venn', 'Odile')],
      ),
      point(
        'What happened to Isolde',
        'Tessa’s mother Isolde drowned off Gull Rock nine winters ago. The family hardly speaks of her.',
        [at(1, 'She had drowned off Gull Rock nine winters ago')],
        [card('Isolde Venn', 'Isolde')],
      ),
    ],
    missed: [
      say('Odile puts the ledger right beside the picture of Isolde.', [
        at(1, 'next to the picture of Isolde'),
      ]),
    ],
    scenes: [
      scene('The open book', 'Looking for a horn button, Tessa reads the ledger until Odile closes it.', [
        at(1, 'because she was looking for a horn button'),
      ]),
    ],
    cards: [
      update('character', 'Tessa Venn', 'A thirteen-year-old girl who wants to know who lights the lamp.', [
        ['She is thirteen and small.', 'Tessa Venn was thirteen, small for it', 'visual'],
        ['Her hair is short and salt-white.', 'with salt-white hair cut short by her own hand', 'visual'],
      ]),
      update('character', 'Isolde Venn', 'Tessa’s mother, who drowned off Gull Rock nine winters ago.', [
        ['She drowned nine winters ago.', 'She had drowned off Gull Rock nine winters ago'],
      ]),
      update(
        'character',
        'Odile Venn',
        'The harbour master and Tessa’s grandmother. She guards a ledger about the lamp.',
        [['She keeps the ledger away from Tessa.', 'She put the ledger on the high shelf']],
      ),
    ],
    relationships: [
      {
        from: 'Isolde Venn',
        to: 'Tessa Venn',
        type: 'parent',
        label: 'mother',
        quote: 'Isolde was Tessa’s mother',
      },
      {
        from: 'Odile Venn',
        to: 'Tessa Venn',
        type: 'relative',
        label: 'grandmother',
        quote: "It lay open on her grandmother's desk",
      },
    ],
    mysteries: [
      clue(
        LAMP_MYSTERY,
        ['Odile Venn'],
        [['Odile knows more than she says.', 'Nobody you should ask about']],
      ),
    ],
    suggestedQuestions: ['What is in Odile’s ledger?', 'What happened to Tessa’s mother?'],
  }),
  2: recap({
    summary: 'Tessa and Pim walk to Gull Rock at low water and meet a tall grey bird on the Drowned Stair.',
    points: [
      point(
        'The walk to Gull Rock',
        'At low water Tessa and her brother Pim walk half a mile north over the stones to Gull Rock.',
        [at(2, 'Gull Rock stands half a mile north of Harrow Quay')],
        [card('Pim Venn', 'Pim'), card('Gull Rock')],
        {
          type: 'diagram',
          caption: 'Where Gull Rock and the Drowned Stair lie',
          diagram: {
            type: 'places',
            places: [
              { id: 'quay', label: 'Harrow Quay', card: null },
              { id: 'rock', label: 'Gull Rock', card: 'Gull Rock' },
              { id: 'stair', label: 'Drowned Stair', card: 'Drowned Stair' },
            ],
            links: [
              {
                from: 'rock',
                to: 'quay',
                direction: 'north',
                distance: 'half a mile',
                quotes: [at(2, 'Gull Rock stands half a mile north of Harrow Quay')],
              },
              {
                from: 'stair',
                to: 'rock',
                direction: 'below',
                distance: null,
                quotes: [at(2, 'Below the lighthouse they found a stair cut into the rock')],
              },
            ],
            unknown: ['How far down the stair goes'],
          },
        },
      ),
      point(
        'The stair into black water',
        'Under the lighthouse a stair leads down into black water. Fishermen stay away from the Drowned Stair.',
        [at(2, 'called it the Drowned Stair and would not anchor near it')],
        [card('Drowned Stair')],
      ),
      point(
        'A grey bird answers Pim',
        'A grey bird as tall as Pim sits there and repeats his words in his own voice.',
        [at(2, 'It was as tall as Pim, with a beak like a bent spoon')],
        [card('Grey bird', 'grey bird')],
      ),
    ],
    missed: [
      say('The path is only open for a short time.', [
        at(2, 'At low water you can walk there, if you are quick'),
      ]),
    ],
    scenes: [
      scene('Over the stones', 'The two children cross at low water and find the stair.', [
        at(2, 'over stones as white as quicklime'),
      ]),
    ],
    cards: [
      update('character', 'Pim Venn', 'Tessa’s nine-year-old brother, who is never quiet.', [
        ['He is nine.', 'who was nine and never quiet', 'visual'],
      ]),
      update('place', 'Drowned Stair', 'A stair cut into Gull Rock that leads down into the sea.', [
        [
          'It goes down into black water.',
          'a stair cut into the rock, going down into black water',
          'visual',
        ],
      ]),
      update('creature', 'Grey bird', 'A tall grey bird that repeats what it hears.', [
        ['It has a beak like a bent spoon.', 'with a beak like a bent spoon', 'visual'],
        ['It speaks in the voice of others.', 'in Pim’s own voice'],
      ]),
      update('place', 'Gull Rock', 'The rock with the lighthouse, half a mile north of Harrow Quay.', [
        ['It can be reached on foot at low water.', 'At low water you can walk there'],
      ]),
    ],
    relationships: [
      {
        from: 'Pim Venn',
        to: 'Tessa Venn',
        type: 'sibling',
        label: 'brother',
        quote: 'Tessa took her brother Pim',
      },
    ],
    suggestedQuestions: ['How do you get to Gull Rock?'],
  }),
  3: recap({
    summary: 'Corvin Hale explains that the bird is a tollbird: it only repeats what somebody really said.',
    points: [
      point(
        'Corvin Hale names the bird',
        'The salt merchant Corvin Hale tells the children that the bird is a tollbird, which repeats sounds it has heard.',
        [at(3, 'It keeps the last sound it was given and pays it out later')],
        [card('Corvin Hale'), card('Tollbird', 'tollbird')],
        {
          type: 'picture',
          subject: 'creature',
          card: 'Tollbird',
          caption: 'A tollbird, tall and grey with a spoon-shaped beak',
          search: 'tall grey bird spoon beak',
          otherSearches: ['shoebill bird'],
          drawing: 'A tall grey bird with a spoon-shaped beak stands on wet stones.',
        },
      ),
      point(
        'Why a tollbird cannot lie',
        'Tollbirds never invent anything, so whatever one says was once said by a person.',
        [at(3, 'So whatever it says, somebody said it first')],
      ),
    ],
    missed: [
      say('Corvin knew Tessa’s mother, and she was curious about the bird too.', [
        at(3, 'Your mother asked me the same thing'),
      ]),
    ],
    scenes: [
      scene('On the quay', 'Corvin counts coins and answers the questions about the bird.', [
        at(3, 'They found him behind a whelk barrel on the quay'),
      ]),
    ],
    cards: [
      update(
        'creature',
        'Tollbird',
        'A tall grey bird that stores the sounds it hears and repeats them later.',
        [
          ['It lives a hundred years.', 'They live a hundred years'],
          ['It never invents a sound.', 'they never invent anything'],
        ],
        'Grey bird',
      ),
      update('character', 'Corvin Hale', 'A merchant on the quay who buys salt and sells lanterns.', [
        ['He trades in salt and lanterns.', 'Corvin Hale bought salt, sold lanterns'],
        ['He knew Isolde.', 'Your mother asked me the same thing'],
      ]),
    ],
    suggestedQuestions: ['What can a tollbird do?'],
  }),
  4: recap({
    summary: 'At a bad supper we see how little Marten and Odile Venn tell the children.',
    points: [
      point(
        'The Venns at dinner',
        'Marten Venn, a boatbuilder, is Odile’s son and was married to Isolde.',
        [at(4, 'Odile Venn passed her son the salt'), at(4, 'I married a woman who liked everything')],
        [card('Marten Venn')],
        familyTree,
      ),
      point(
        'Marten sees the ledger',
        'He notices that Odile is writing in the ledger again, and she does not answer.',
        [at(4, 'you have been writing in that book again')],
      ),
    ],
    missed: [
      say('When Pim asks about his mother, Marten leaves and stays away until dark.', [
        at(4, 'did not come back until dark'),
      ]),
    ],
    scenes: [
      scene('Supper', 'Burnt leeks, an unanswered question and an early end to the meal.', [
        at(4, 'He set the burnt leeks on the table'),
      ]),
    ],
    cards: [
      update('character', 'Marten Venn', 'A boatbuilder, the father of Tessa and Pim and the son of Odile.', [
        ['He builds boats.', 'Marten Venn built boats and could not cook'],
        ['He avoids talking about Isolde.', 'Then he went out to the boat shed'],
      ]),
    ],
    relationships: [
      {
        from: 'Odile Venn',
        to: 'Marten Venn',
        type: 'parent',
        label: 'mother',
        quote: 'Odile Venn passed her son the salt',
      },
      {
        from: 'Marten Venn',
        to: 'Isolde Venn',
        type: 'spouse',
        label: 'husband',
        quote: 'I married a woman who liked everything',
      },
      {
        from: 'Marten Venn',
        to: 'Tessa Venn',
        type: 'parent',
        label: 'father',
        quote: 'dared his children to laugh',
      },
      {
        from: 'Marten Venn',
        to: 'Pim Venn',
        type: 'parent',
        label: 'father',
        quote: 'dared his children to laugh',
      },
    ],
    suggestedQuestions: ['How are the Venns related?'],
  }),
  5: recap({
    summary:
      'The Lamp Watch rows out to catch whoever lights the lamp and fails, but Tessa sees a lantern move.',
    points: [
      point(
        'Four boats on one rope',
        'The Lamp Watch rows out in four boats on one rope, with Odile in the lead and Marten behind her.',
        [at(5, 'four boats joined by one tarred rope')],
        [card('Lamp Watch')],
        {
          type: 'diagram',
          caption: 'The four boats of the Lamp Watch',
          diagram: {
            type: 'positions',
            cols: 3,
            rows: 3,
            topLabel: 'towards Gull Rock',
            items: [
              {
                id: 'b1',
                label: 'Odile',
                card: 'Odile Venn',
                kind: 'person',
                col: 1,
                row: 0,
                quotes: [at(5, 'Odile stood in the first boat with a horn')],
              },
              {
                id: 'b2',
                label: 'Marten',
                card: 'Marten Venn',
                kind: 'person',
                col: 1,
                row: 1,
                quotes: [at(5, 'Marten rowed the second, close behind her')],
              },
              {
                id: 'b3',
                label: 'Third boat',
                card: null,
                kind: 'object',
                col: 0,
                row: 2,
                quotes: [at(5, 'The third and fourth followed side by side')],
              },
              {
                id: 'b4',
                label: 'Fourth boat',
                card: null,
                kind: 'object',
                col: 2,
                row: 2,
                quotes: [at(5, 'The third and fourth followed side by side')],
              },
            ],
            moves: [],
            unknown: ['Who rowed the last two boats'],
          },
        },
      ),
      point(
        'The lamp goes dark',
        'The lamp goes dark as they come near and is lit again once they turn back.',
        [at(5, 'the boats turned for home, and behind them it was lit again')],
        [mystery('The lamp goes dark', LAMP_MYSTERY)],
      ),
      point('A lantern on the gallery', 'Tessa, hidden under the nets, sees a lantern cross the gallery.', [
        at(5, 'she saw a lantern cross the gallery'),
      ]),
    ],
    missed: [
      say('Whoever is out there can see the boats coming.', [
        at(5, 'When they were a hundred strokes from the rock the lamp went dark'),
      ]),
    ],
    scenes: [
      scene('Out at dusk', 'Four boats row towards the rock and turn back with nothing.', [
        at(5, 'The Lamp Watch rowed out at dusk'),
      ]),
    ],
    cards: [
      update('group', 'Lamp Watch', 'Townspeople who row out in four boats to watch the lamp.', [
        ['It has four boats on one rope.', 'four boats joined by one tarred rope', 'visual'],
      ]),
    ],
    relationships: [
      {
        from: 'Odile Venn',
        to: 'Lamp Watch',
        type: 'leads',
        label: 'leads',
        quote: 'Odile stood in the first boat with a horn',
      },
    ],
    mysteries: [
      clue(
        LAMP_MYSTERY,
        ['Lamp Watch'],
        [['Someone carries a lantern along the gallery.', 'she saw a lantern cross the gallery']],
      ),
    ],
    suggestedQuestions: ['How did the four boats row?'],
  }),
  6: recap({
    summary: 'Alone on the Drowned Stair, Tessa hears three knocks from under the stone.',
    points: [
      point(
        'Tessa goes down alone',
        'Tessa returns alone when the sea is far out and the Drowned Stair is dry further down than usual.',
        [at(6, 'the Drowned Stair was dry to the seventeenth step')],
        [card('Drowned Stair')],
      ),
      point(
        'Something answers from below',
        'Something knocks three times from below, and stops when she knocks back.',
        [at(6, 'three slow knocks, from under the stone'), at(6, 'The knocking stopped at once')],
        [mystery('Something knocks three times', KNOCK_MYSTERY)],
      ),
    ],
    missed: [
      say('The tollbird, which repeats everything, stays silent here.', [
        at(6, 'for the first time, said nothing at all'),
      ]),
    ],
    scenes: [
      scene('The dry steps', 'Tessa sits by the still water, listens and answers the knocking.', [
        at(6, 'She knocked back, three times, with a pebble'),
      ]),
    ],
    cards: [
      update('place', 'Drowned Stair', 'A stair under Gull Rock. Something knocks from beneath it.', [
        ['Knocking comes from under the stone.', 'Something knocked: three slow knocks'],
      ]),
    ],
    mysteries: [
      clue(
        KNOCK_MYSTERY,
        ['Drowned Stair'],
        [
          ['Three knocks come from below, where there is only sea.', 'where there was nothing but sea'],
          ['It stops when Tessa answers.', 'The knocking stopped at once, as if it had been caught'],
        ],
      ),
    ],
    suggestedQuestions: ['What did Tessa hear on the stair?'],
  }),
  7: recap({
    summary: 'Corvin Hale leaves supplies on the stones each month and is paid in salt lanterns.',
    points: [
      point(
        'The load on the stones',
        'Corvin Hale secretly leaves oil, candles, bread and ink on the stones each month.',
        [at(7, 'packed a crate that he entered in no book')],
        [card('Corvin Hale')],
      ),
      point(
        'What Corvin is paid',
        'He is paid with a finely cut salt lantern, made by someone he has never asked about.',
        [at(7, 'one salt lantern, cut so finely that the light came through it pink')],
        [card('Salt lantern', 'salt lantern')],
      ),
    ],
    missed: [
      say('The person who cuts the lanterns is left-handed.', [at(7, 'the knife was held in the left hand')]),
    ],
    scenes: [
      scene('The crate', 'A sealed crate goes out at low water and is gone by morning.', [
        at(7, 'He sealed it with green wax and left it on the stones'),
      ]),
    ],
    cards: [
      update('object', 'Salt lantern', 'A lantern cut from salt so finely that light shines through it.', [
        ['Its light is pink.', 'the light came through it pink', 'visual'],
      ]),
      update('character', 'Corvin Hale', 'A merchant who secretly supplies someone on Gull Rock.', [
        ['He leaves a crate out every month.', 'Every first Monday, Corvin Hale packed a crate'],
      ]),
    ],
    mysteries: [
      clue(
        LAMP_MYSTERY,
        ['Corvin Hale'],
        [
          ['Someone out there receives lamp oil.', 'Lamp oil, candles, bread, a bottle of ink'],
          ['That person is left-handed.', 'the knife was held in the left hand'],
        ],
      ),
    ],
  }),
  8: recap({
    summary: 'Tessa walks into the lighthouse and meets a masked keeper who knows her grandmother’s name.',
    points: [
      point(
        'The masked keeper',
        'The lighthouse door is open, and Tessa meets a masked keeper at the lamp.',
        [at(8, 'with a mask of sailcloth and one fishskin glove')],
        [card('The keeper', 'masked keeper')],
        {
          type: 'picture',
          subject: 'character',
          card: 'The keeper',
          caption: 'The keeper in a long coat and a sailcloth mask',
          search: 'lighthouse keeper sailcloth mask long coat',
          otherSearches: [],
          drawing: 'A person in a long coat and a sailcloth mask stands beside a lamp.',
        },
      ),
      point('A message for Odile', 'The keeper sends her away with a message for Odile.', [
        at(8, 'Tell Odile that the lamp is in order'),
      ]),
    ],
    explained: [
      {
        title: 'Why does the keeper wear a mask?',
        ...say('The keeper does not say. It is still open who is behind it.', [
          at(8, 'with a mask of sailcloth and one fishskin glove'),
        ]),
      },
    ],
    missed: [
      say('The keeper trims the wick with the left hand, like whoever cuts the salt lanterns.', [
        at(8, 'The keeper trimmed the wick left-handed'),
        at(7, 'the knife was held in the left hand'),
      ]),
    ],
    scenes: [
      scene('The last landing', 'A short talk with a rough voice behind a mask.', [
        at(8, 'as though it had been stored somewhere damp'),
      ]),
    ],
    cards: [
      update('character', 'The keeper', 'A masked figure who tends the lamp on Gull Rock.', [
        [
          'Wears a long coat, a sailcloth mask and one glove.',
          'with a mask of sailcloth and one fishskin glove',
          'visual',
        ],
        ['Is left-handed.', 'The keeper trimmed the wick left-handed'],
        ['Knows Odile.', 'So the keeper knew her grandmother’s name'],
      ]),
    ],
    mysteries: [
      clue(
        LAMP_MYSTERY,
        ['The keeper'],
        [['A masked keeper trims the wick.', 'The keeper trimmed the wick left-handed, without hurry']],
      ),
    ],
    suggestedQuestions: ['What do we know about the keeper?'],
  }),
  9: recap({
    summary: 'During slackwater the tollbird sings in the voice of Pim’s mother.',
    points: [
      point(
        'The sea stands still',
        'Twice a month the sea stands still for an hour, called slackwater, and the tollbird sings.',
        [at(9, 'Twice a month the sea stands still for an hour')],
        [card('Slackwater', 'slackwater')],
      ),
      point(
        'The bird sings a wrong word',
        'It sings a skipping song with the mistake that Isolde always made. Pim has heard it for years.',
        [at(9, 'She always got the third line wrong')],
        [card('Isolde Venn', 'Isolde')],
      ),
    ],
    missed: [
      say('A tollbird keeps the last sound it was given, so the song cannot be old.', [
        at(3, 'It keeps the last sound it was given'),
        at(9, 'last winter, and the winter before that'),
      ]),
    ],
    scenes: [
      scene('On the gallery', 'The bird sings and the children argue about what Pim can remember.', [
        at(9, 'It sang now, on the rail of the gallery'),
      ]),
    ],
    cards: [
      update('term', 'Slackwater', 'The hour, twice a month, when the sea stands still.', [
        ['It lasts an hour, twice a month.', 'Twice a month the sea stands still for an hour'],
      ]),
    ],
    mysteries: [
      clue(
        LAMP_MYSTERY,
        ['Tollbird'],
        [['The bird sings in a voice Pim knows.', 'a skipping song, in a woman’s voice']],
      ),
    ],
  }),
  10: recap({
    summary:
      'The keeper takes off the mask. She is Isolde, who never drowned and has lit the lamp ever since.',
    points: [
      point(
        'Tessa works it out',
        'Tessa reasons that someone must have sung to the bird this year, and asks the keeper to take off the mask.',
        [at(10, 'Somebody sang to it this year')],
        [card('The keeper', 'keeper')],
      ),
      point(
        'The mask comes off',
        'The keeper is Isolde Venn. She did not drown, and she has lit the lamp every night.',
        [
          at(10, 'I did not drown'),
          at(10, 'I lit the lamp the night the old man was buried, and every night since'),
        ],
        [card('Isolde Venn')],
        {
          type: 'diagram',
          caption: 'Isolde and the lamp',
          diagram: {
            type: 'timeline',
            events: [
              {
                id: 'gone',
                label: 'Isolde is said to have drowned',
                when: 'nine winters ago',
                cards: ['Isolde Venn'],
                quotes: [at(1, 'She had drowned off Gull Rock nine winters ago')],
              },
              {
                id: 'lit',
                label: 'The lamp burns on the night of the funeral',
                when: null,
                cards: ['Gull Rock'],
                quotes: [at(0, 'That night the lamp burned all the same')],
              },
              {
                id: 'found',
                label: 'Tessa finds Isolde at the lamp',
                when: null,
                cards: ['Tessa Venn', 'Isolde Venn'],
                quotes: [at(10, 'said Isolde Venn')],
              },
            ],
            unknown: ['Why she could not come home'],
          },
        },
      ),
    ],
    missed: [
      say('She says that she could not come home, but not why.', [
        at(10, 'Somebody had to, and I could not come home'),
      ]),
    ],
    scenes: [
      scene('The mask', 'The mask comes off and Tessa forgets her questions.', [
        at(10, 'The sailcloth came away, and beneath it was the face from the high shelf'),
      ]),
    ],
    cards: [
      update(
        'character',
        'Isolde Venn',
        'Tessa’s mother. She did not drown and lives in the lighthouse as its keeper.',
        [
          ['She did not drown.', 'I did not drown'],
          ['She has a scar from ear to chin.', 'with a silver scar from ear to chin', 'visual'],
        ],
      ),
    ],
    relationships: [
      {
        from: 'The keeper',
        to: 'Isolde Venn',
        type: 'same_as',
        label: 'is',
        quote: 'beneath it was the face from the high shelf',
      },
    ],
    mysteries: [
      clue(
        LAMP_MYSTERY,
        ['Isolde Venn'],
        [['Isolde says that she lit it.', 'I lit the lamp the night the old man was buried']],
      ),
    ],
    proposedAnswers: [
      {
        mystery: LAMP_MYSTERY,
        answer:
          'Isolde Venn. She did not drown, and she has lit the lamp every night since the old keeper was buried.',
        quotes: [at(10, 'I lit the lamp the night the old man was buried, and every night since')],
      },
    ],
    suggestedQuestions: ['Who is the keeper?'],
  }),
  11: recap({
    summary: 'Marten has known for years that Isolde is alive. He swore not to ask what she is guarding.',
    points: [
      point(
        'Nine letters in a tin',
        'Marten has nine letters to Gull Rock in a tin, none of them sent.',
        [at(11, 'nine letters, one for each winter')],
        [card('Marten Venn', 'Marten')],
      ),
      point(
        'What Marten swore',
        'He saw Isolde at the lamp in the first year, and she made him swear not to ask what she guards.',
        [at(11, 'I saw her at the lamp the first year'), at(11, 'That I would not ask what she is guarding')],
      ),
    ],
    missed: [
      say('He kept his word but wrote it all down.', [at(11, 'So I never asked. I only wrote it down')]),
    ],
    scenes: [
      scene('The boat shed', 'Marten opens the tin and explains himself to Tessa.', [
        at(11, 'Marten kept them in a biscuit tin under the workbench'),
      ]),
    ],
    cards: [
      update(
        'character',
        'Marten Venn',
        'Tessa’s father. He has known for nine years that Isolde is alive.',
        [['He knew where Isolde was.', 'I saw her at the lamp the first year']],
      ),
    ],
    mysteries: [
      clue(
        KNOCK_MYSTERY,
        ['Isolde Venn'],
        [['Isolde is guarding something.', 'That I would not ask what she is guarding']],
      ),
    ],
  }),
  12: recap({
    summary: 'Odile knew as well. She burns the page that recorded how Isolde left.',
    points: [
      point(
        'The page that Odile hid',
        'Odile had noted the hour at which Isolde walked out over the stones, and hid the page.',
        [at(12, 'the hour at which her son’s wife had walked out over the stones')],
        [card('Odile Venn', 'Odile')],
      ),
      point('The page burns', 'She burns it now.', [
        at(12, 'She burned the page now, and warmed her hands on it'),
      ]),
    ],
    missed: [say('Isolde left on purpose.', [at(12, 'did not look back')])],
    scenes: [
      scene('The page', 'Odile reads the page one last time and burns it.', [
        at(12, 'There was a torn page in the ledger'),
      ]),
    ],
    cards: [
      update(
        'character',
        'Odile Venn',
        'The harbour master. She knew for nine winters that Isolde had left alive.',
        [['She tore the page out herself.', 'Odile Venn had torn it herself']],
      ),
    ],
  }),
  13: recap({
    summary:
      'Isolde shows her children an iron grating under the stair. Something behind it knocks, now four times.',
    points: [
      point(
        'The grating below the stair',
        'At the bottom of the Drowned Stair is a grating with marks made from below.',
        [at(13, 'the marks on it had been made from below')],
        [card('Drowned Stair')],
      ),
      point(
        'Four knocks',
        'Isolde has listened for nine winters and does not know what it is. This time it knocks four times.',
        [
          at(13, 'That is all I know, and I have listened for nine winters'),
          at(13, 'for the first time, a fourth'),
        ],
        [mystery('does not know what it is', KNOCK_MYSTERY)],
      ),
    ],
    missed: [
      say('Before, it knocked three times whatever the lamp did.', [
        at(13, 'it does not stop when the lamp is dark'),
      ]),
    ],
    scenes: [
      scene('At the grating', 'The family listens by the light of a salt lantern.', [
        at(13, 'On the last dry step there was an iron grating'),
      ]),
    ],
    cards: [
      update(
        'place',
        'Drowned Stair',
        'A stair under Gull Rock that ends at an iron grating. Something knocks behind it.',
        [['An iron grating closes it off.', 'On the last dry step there was an iron grating', 'visual']],
      ),
    ],
    mysteries: [
      clue(
        KNOCK_MYSTERY,
        ['Isolde Venn'],
        [
          ['The marks were made from below.', 'the marks on it had been made from below'],
          ['It knocks a fourth time.', 'three slow knocks, and then, for the first time, a fourth'],
        ],
      ),
    ],
  }),
  14: recap({
    summary: 'Isolde comes home and the lamp stays dark, while the bird repeats four knocks over the water.',
    points: [
      point(
        'The family rows home',
        'The family rows home with Isolde, and the lamp stays dark.',
        [at(14, 'for the first night in living memory the lamp stayed dark')],
        [card('Isolde Venn', 'Isolde')],
      ),
      point(
        'The last knocks',
        'Behind them the tollbird repeats four knocks.',
        [at(14, 'four knocks, slow and patient, over the flat black water')],
        [card('Tollbird', 'tollbird')],
      ),
    ],
    missed: [say('Isolde still carries the wick.', [at(14, 'she touched the cold wick in her pocket')])],
    scenes: [
      scene('Rowing home', 'Five people in one boat, and nobody asleep in the town.', [
        at(14, 'They rowed home together, five in one boat'),
      ]),
    ],
    cards: [
      update(
        'character',
        'Isolde Venn',
        'Tessa’s mother. After nine winters as the keeper she has come home.',
        [['She came home.', 'Isolde sat between her children']],
      ),
    ],
    mysteries: [
      clue(
        KNOCK_MYSTERY,
        ['Tollbird'],
        [['The bird has heard four knocks.', 'the last sound it had been given: four knocks']],
      ),
    ],
  }),
};

const answered = (blocks: AiAnswer['blocks'], ref: string | null = null): AiAnswer => ({
  status: 'answered',
  blocks,
  clues: [],
  mystery: ref,
});
const text = (value: AiText): AiAnswer['blocks'][number] => ({ type: 'text', ...value });

/**
 * Answers to known questions. An answer applies once chapter `minOrd` is read, and the one with the highest
 * `minOrd` wins. Quotes from unread chapters must be left out by the caller.
 */
export const answerOutputs: { question: string; minOrd: number; output: AiAnswer }[] = [
  {
    question: 'How are the Venns related?',
    minOrd: 4,
    output: answered([
      text(
        say(
          'Odile Venn is Marten’s mother. Marten was married to Isolde, and Tessa and Pim are his children.',
          [at(4, 'Odile Venn passed her son the salt'), at(4, 'I married a woman who liked everything')],
          [card('Odile Venn'), card('Marten Venn', 'Marten')],
        ),
      ),
      familyTree,
      text(
        say('The family hardly speaks about Isolde, who drowned nine winters ago.', [
          at(1, 'in the Venn house her name was only said on that one day'),
        ]),
      ),
    ]),
  },
  {
    question: LAMP_MYSTERY,
    minOrd: 10,
    output: answered(
      [
        text(
          say(
            'Isolde Venn. She has lit it every night since the old keeper was buried.',
            [at(10, 'I lit the lamp the night the old man was buried, and every night since')],
            [card('Isolde Venn')],
          ),
        ),
      ],
      LAMP_MYSTERY,
    ),
  },
  {
    question: LAMP_MYSTERY,
    minOrd: 0,
    output: {
      status: 'not_revealed',
      blocks: [],
      clues: [
        at(0, 'That night the lamp burned all the same'),
        at(5, 'she saw a lantern cross the gallery'),
        at(7, 'the knife was held in the left hand'),
      ],
      mystery: LAMP_MYSTERY,
    },
  },
  {
    question: KNOCK_MYSTERY,
    minOrd: 0,
    output: {
      status: 'not_revealed',
      blocks: [],
      clues: [
        at(6, 'three slow knocks, from under the stone'),
        at(13, 'the marks on it had been made from below'),
      ],
      mystery: KNOCK_MYSTERY,
    },
  },
];
