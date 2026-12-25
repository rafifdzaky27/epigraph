import { type Id, newId } from '@epigraph/shared';
import { useNavigate } from 'react-router';
import { useCards, useOps } from '../../data';
import { searchCards } from '../../data/search';
import { paths } from '../../routes';
import { Button, cx, DiscardButton, PickList, ScreenTitle, TextField, useDraft } from '../../ui';
import { sortCards } from '../cards/view';
import { useViewParam } from './MysteryList';
import { MysteryPage } from './MysteryPage';
import styles from './mysteries.module.css';

const MAX_CARDS = 20;

export const AddMystery = ({ bookId }: { bookId: Id }) => {
  const cards = useCards(bookId);
  const { dispatch } = useOps();
  const navigate = useNavigate();
  const { query } = useViewParam();
  const draft = useDraft<{ question: string; cardIds: readonly Id[] }>(`mystery.new.${bookId}`);
  const { question, cardIds } = draft.value ?? { question: '', cardIds: [] };
  // A chosen card may have been hidden since.
  const chosen = cardIds.flatMap((id) => cards?.find((card) => card.id === id) ?? []);
  const list = `${paths.mysteries(bookId)}${query}`;
  const save = () => {
    const mysteryId = newId();
    dispatch({
      type: 'mystery.add',
      payload: { mysteryId, bookId, question: question.trim(), cardIds: chosen.map((card) => card.id) },
    });
    draft.clear();
    navigate(`${paths.mysteryDetail(bookId, mysteryId)}${query}`, {
      replace: true,
      state: { made: mysteryId },
    });
  };
  return (
    <MysteryPage
      bookId={bookId}
      title="New mystery"
      back={{ label: 'Mysteries', to: list }}
      // Always in reach. At the end of the page the navigation covered the button.
      dock={
        <div className={cx(styles.buttons, styles.docked)}>
          <Button variant="small" disabled={!question.trim()} onClick={save}>
            Add mystery
          </Button>
          <DiscardButton
            typed={question !== ''}
            onDiscard={() => {
              draft.clear();
              navigate(list, { replace: true });
            }}
          />
        </div>
      }
    >
      <ScreenTitle>New mystery</ScreenTitle>
      <div className={styles.newForm}>
        <TextField
          label="Question"
          value={question}
          onChange={(value) => draft.save({ question: value, cardIds })}
          maxLength={1000}
          placeholder="What do you want to find out?"
          multiline
        />
        {cards && cards.length > 0 && (
          <PickList
            label="Related cards (optional)"
            placeholder="Search cards"
            find={(search) => (search.trim() ? searchCards(cards, search) : sortCards(cards, 'main'))}
            chosen={chosen}
            onChange={(next) => draft.save({ question, cardIds: next.map((card) => card.id) })}
            max={MAX_CARDS}
          />
        )}
      </div>
    </MysteryPage>
  );
};
