import { type Id, newId } from '@epigraph/shared';
import type { FormEvent } from 'react';
import { useNavigate } from 'react-router';
import { useCards, useOps } from '../../data';
import { paths } from '../../routes';
import { Button, DiscardButton, ScreenTitle, TextField, useDraft } from '../../ui';
import { useViewParam } from './MysteryList';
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
  const chosen = cards ? cardIds.filter((id) => cards.some((card) => card.id === id)) : cardIds;
  const leave = () => navigate(`${paths.mysteries(bookId)}${query}`, { replace: true });
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!question.trim()) return;
    const mysteryId = newId();
    dispatch({
      type: 'mystery.add',
      payload: { mysteryId, bookId, question: question.trim(), cardIds: [...chosen] },
    });
    draft.clear();
    navigate(`${paths.mysteryDetail(bookId, mysteryId)}${query}`, {
      replace: true,
      state: { made: mysteryId },
    });
  };
  return (
    <>
      <ScreenTitle>New mystery</ScreenTitle>
      <form className={styles.newForm} onSubmit={submit}>
        <TextField
          label="Question"
          value={question}
          onChange={(value) => draft.save({ question: value, cardIds })}
          maxLength={1000}
          placeholder="What do you want to find out?"
          multiline
        />
        {cards && cards.length > 0 && (
          <fieldset className={styles.cardChoices}>
            <legend className={styles.fieldLabel}>Related cards (optional)</legend>
            <div>
              {cards.map((card) => (
                <label key={card.id}>
                  <input
                    type="checkbox"
                    checked={chosen.includes(card.id)}
                    disabled={!chosen.includes(card.id) && chosen.length >= MAX_CARDS}
                    onChange={(event) =>
                      draft.save({
                        question,
                        cardIds: event.target.checked
                          ? [...cardIds, card.id]
                          : cardIds.filter((id) => id !== card.id),
                      })
                    }
                  />
                  <span>{card.name}</span>
                </label>
              ))}
            </div>
          </fieldset>
        )}
        <Button variant="main" type="submit" disabled={!question.trim()}>
          Add mystery
        </Button>
        <DiscardButton
          typed={question !== ''}
          fullWidth
          onDiscard={() => {
            draft.clear();
            leave();
          }}
        />
      </form>
    </>
  );
};
