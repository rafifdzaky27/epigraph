import { CHAPTER_KINDS, type ChapterKind, chapterLabel, type DraftChapter, type Id } from '@epigraph/shared';
import { ArrowRightIcon } from '@phosphor-icons/react/dist/csr/ArrowRight';
import { EyeSlashIcon } from '@phosphor-icons/react/dist/csr/EyeSlash';
import { useState } from 'react';
import { Button, blurOnLeave, QuietLine } from '../../ui';
import { groupChapters, groupName } from '../chapters/groups';
import styles from './AddBook.module.css';
import type { Correction, Corrections } from './draft';

const KIND_NAMES: Record<ChapterKind, string> = {
  prelude: 'Prelude',
  prologue: 'Prologue',
  chapter: 'Chapter',
  interlude: 'Interlude',
  epilogue: 'Epilogue',
  other: 'Other section',
};

/** One line per part, without any title: the position of the reader is not known yet. */
const summary = (chapters: readonly DraftChapter[]): { key: string; text: string }[] => {
  const groups = groupChapters(chapters.map((chapter) => ({ ...chapter, read: false })));
  const lastPart = groups.findLast((group) => group.type === 'part')?.key;
  const lines: { key: string; text: string; loose: number }[] = [];
  for (const group of groups) {
    const count = group.chapters.length;
    const first = group.chapters[0] as (typeof group.chapters)[number];
    if (group.type === 'single' && first.kind === 'chapter') {
      // Chapters outside of parts are counted together.
      const previous = lines.at(-1);
      if (previous && previous.loose > 0) {
        previous.loose += 1;
        previous.text = `${previous.loose} chapters`;
      } else lines.push({ key: group.key, text: chapterLabel(first), loose: 1 });
      continue;
    }
    const name = groupName(group);
    const text =
      group.type === 'interludes'
        ? `${name}, ${count}`
        : group.type === 'part' && group.key !== lastPart
          ? `${name}, ${count} chapter${count === 1 ? '' : 's'}`
          : name;
    lines.push({ key: group.key, text, loose: 0 });
  }
  return lines;
};

export const ChapterSummary = ({
  chapters,
  onContinue,
  onCorrect,
}: {
  chapters: readonly DraftChapter[];
  onContinue(): void;
  onCorrect(): void;
}) => (
  <>
    <h2 className="t-reading">Are these the right chapters?</h2>
    <ul className={styles.parts}>
      {summary(chapters.filter((chapter) => chapter.included)).map((line) => (
        <li key={line.key}>{line.text}</li>
      ))}
    </ul>
    {chapters.some((chapter) => chapter.titleHidden) && (
      <QuietLine icon={EyeSlashIcon}>Titles stay hidden until you mark chapters as read.</QuietLine>
    )}
    <div className={styles.buttons}>
      <Button
        variant="main"
        icon={ArrowRightIcon}
        disabled={!chapters.some((chapter) => chapter.included)}
        onClick={onContinue}
      >
        Yes, continue
      </Button>
      <Button variant="outline" fullWidth onClick={onCorrect}>
        Correct the chapters
      </Button>
    </div>
  </>
);

export const ChapterCorrection = ({
  chapters,
  onChange,
  onDone,
}: {
  /** With the corrections already applied. */
  chapters: readonly DraftChapter[];
  onChange(change: (corrections: Corrections) => Corrections): void;
  onDone(): void;
}) => {
  const [editing, setEditing] = useState<Id | null>(null);
  const set = ({ id, kind, number, included }: DraftChapter, patch: Partial<Correction>) =>
    onChange((all) => ({ ...all, [id]: { kind, number, included, ...patch } }));
  return (
    <>
      <h2 className="t-reading">Correct the chapters</h2>
      <p className="t-body">Untick what is not part of the story. Change a wrong type or number.</p>
      <ul className={styles.parts}>
        {chapters.map((chapter) => {
          const label = chapterLabel(chapter);
          const open = editing === chapter.id;
          return (
            <li key={chapter.id} className={styles.correction}>
              <div className={styles.correctionRow}>
                <label className={styles.include}>
                  <input
                    type="checkbox"
                    checked={chapter.included}
                    onChange={() => set(chapter, { included: !chapter.included })}
                  />
                  <span>
                    <span className={styles.label}>{label}</span>
                    <span className="t-small">
                      {chapter.included ? `${chapter.words} words` : `Left out, ${chapter.words} words`}
                    </span>
                  </span>
                </label>
                <button
                  type="button"
                  className={styles.change}
                  aria-expanded={open}
                  aria-label={`Change ${label}`}
                  onClick={() => setEditing(open ? null : chapter.id)}
                >
                  {open ? 'Done' : 'Change'}
                </button>
              </div>
              {open && (
                <div className={styles.editor}>
                  <label>
                    <span className="t-small">Type</span>
                    <select
                      value={chapter.kind}
                      onChange={(event) => {
                        const kind = event.target.value as ChapterKind;
                        // Only these are counted. A former "Chapter 12" must not become "Epilogue 12".
                        const counted = kind === 'chapter' || kind === 'interlude';
                        set(chapter, { kind, number: counted ? chapter.number : null });
                      }}
                    >
                      {CHAPTER_KINDS.map((kind) => (
                        <option key={kind} value={kind}>
                          {KIND_NAMES[kind]}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label>
                    <span className="t-small">Number</span>
                    <input
                      ref={blurOnLeave}
                      type="number"
                      inputMode="numeric"
                      min={0}
                      step={1}
                      value={chapter.number ?? ''}
                      onChange={(event) => {
                        const value = event.target.value === '' ? null : Number(event.target.value);
                        if (value === null || (Number.isInteger(value) && value >= 0)) {
                          set(chapter, { number: value });
                        }
                      }}
                    />
                  </label>
                </div>
              )}
            </li>
          );
        })}
      </ul>
      <div className={styles.buttons}>
        <Button
          variant="main"
          icon={ArrowRightIcon}
          disabled={!chapters.some((chapter) => chapter.included)}
          onClick={onDone}
        >
          Continue
        </Button>
      </div>
    </>
  );
};
