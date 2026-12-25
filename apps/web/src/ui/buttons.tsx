import type { Icon } from '@phosphor-icons/react';
import { ArrowRightIcon } from '@phosphor-icons/react/dist/csr/ArrowRight';
import { ArrowSquareOutIcon } from '@phosphor-icons/react/dist/csr/ArrowSquareOut';
import { BookOpenIcon } from '@phosphor-icons/react/dist/csr/BookOpen';
import { CaretDownIcon } from '@phosphor-icons/react/dist/csr/CaretDown';
import { CaretUpIcon } from '@phosphor-icons/react/dist/csr/CaretUp';
import type { ReactNode } from 'react';
import { Link } from 'react-router';
import styles from './buttons.module.css';
import { cx } from './helpers';

/** Where a control leads: a screen, another site, or an action on this page. */
export type Target =
  | { to: string; href?: never; onClick?: () => void }
  | { href: string; to?: never; onClick?: never }
  | { onClick: () => void; to?: never; href?: never };

interface TapProps {
  target: Target;
  className?: string | undefined;
  disabled?: boolean | undefined;
  expanded?: boolean | undefined;
  label?: string | undefined;
  children: ReactNode;
}

/** Renders a target as the element that fits it. */
export const Tap = ({ target, className, disabled, expanded, label, children }: TapProps) => {
  if (target.to !== undefined) {
    return (
      <Link to={target.to} onClick={target.onClick} className={className} aria-label={label}>
        {children}
      </Link>
    );
  }
  if (target.href !== undefined) {
    return (
      <a href={target.href} target="_blank" rel="noreferrer" className={className} aria-label={label}>
        {children}
      </a>
    );
  }
  return (
    <button
      type="button"
      onClick={target.onClick}
      className={className}
      disabled={disabled}
      aria-expanded={expanded}
      aria-label={label}
    >
      {children}
    </button>
  );
};

const pickTarget = (props: Target): Target =>
  props.to !== undefined
    ? { to: props.to, ...(props.onClick && { onClick: props.onClick }) }
    : props.href !== undefined
      ? { href: props.href }
      : { onClick: props.onClick };

export type ButtonProps = {
  /** `main`: one per screen. `small`: filled answer in a message. `outline`: everything else. */
  variant: 'main' | 'small' | 'outline';
  icon?: Icon;
  /** Outline buttons hug their label unless this is set. Main buttons are always full width. */
  fullWidth?: boolean;
  /** Two buttons in one narrow row. */
  compact?: boolean;
  disabled?: boolean;
  children: ReactNode;
} & (Target | { type: 'submit'; onClick?: never; to?: never; href?: never });

export const Button = (props: ButtonProps) => {
  const { variant, icon: Glyph, fullWidth, compact, disabled, children } = props;
  const className = cx(
    styles.button,
    styles[variant],
    fullWidth && styles.fullWidth,
    compact && styles.compact,
  );
  const content = (
    <>
      {Glyph && (
        <Glyph
          size={variant === 'main' ? 20 : 17}
          weight={variant === 'main' ? 'bold' : 'regular'}
          aria-hidden
        />
      )}
      <span>{children}</span>
    </>
  );
  if ('type' in props) {
    return (
      <button type="submit" className={className} disabled={disabled}>
        {content}
      </button>
    );
  }
  return (
    <Tap target={pickTarget(props)} className={className} disabled={disabled}>
      {content}
    </Tap>
  );
};

export type IconButtonProps = {
  icon: Icon;
  /** Read out, because the button shows no text. */
  label: string;
  size?: number;
  disabled?: boolean;
} & Target;

export const IconButton = (props: IconButtonProps) => {
  const { icon: Glyph, label, size = 20, disabled } = props;
  return (
    <Tap target={pickTarget(props)} className={styles.iconButton} disabled={disabled} label={label}>
      <Glyph size={size} weight="bold" aria-hidden />
    </Tap>
  );
};

export type TextLinkProps = {
  children: ReactNode;
  /** For text that opens in place. Turns the arrow into a caret. */
  expanded?: boolean;
} & Target;

export const TextLink = (props: TextLinkProps) => {
  const { children, expanded } = props;
  const Trailing =
    expanded !== undefined
      ? expanded
        ? CaretUpIcon
        : CaretDownIcon
      : props.href !== undefined
        ? ArrowSquareOutIcon
        : ArrowRightIcon;
  return (
    <Tap target={pickTarget(props)} className={styles.textLink} expanded={expanded}>
      <span>{children}</span>
      <Trailing size={18} weight="bold" aria-hidden />
    </Tap>
  );
};

/** Opens the recap of the chapter that a statement comes from. */
export const ChapterSource = ({ to, label }: { to: string; label: string }) => (
  <Link to={to} className={styles.source}>
    <BookOpenIcon size={19} aria-hidden />
    <span>{label}</span>
  </Link>
);
