import { type Id, newId } from '@epigraph/shared';
import { type FormEvent, useState } from 'react';
import { useNavigate } from 'react-router';
import { useCards, useOps } from '../../data';
import { paths } from '../../routes';
import { Button, ScreenTitle, TextField } from '../../ui';
import { useViewParam } from './MysteryList';
import styles from './mysteries.module.css';

const MAX_CARDS = 20;

export const AddMystery = ({ bookId }: { bookId: Id }) => {
  const cards = useCards(bookId);
  const { dispatch } = useOps();
  const navigate = useNavigate();
  const { query } = useViewParam();
  const [question, setQuestion] = useState('');
  const [chosen, setChosen] = useState<readonly Id[]>([]);
  const leave = () => navigate(`${paths.mysteries(bookId)}${query}`, { replace: true });
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!question.trim()) return;
    const mysteryId = newId();
    dispatch({
      type: 'mystery.add',
      payload: { mysteryId, bookId, question: question.trim(), cardIds: [...chosen] },
    });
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
          onChange={setQuestion}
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
                      setChosen(
                        event.target.checked ? [...chosen, card.id] : chosen.filter((id) => id !== card.id),
                      )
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
        <Button variant="outline" fullWidth onClick={leave}>
          Cancel
        </Button>
      </form>
    </>
  );
};
