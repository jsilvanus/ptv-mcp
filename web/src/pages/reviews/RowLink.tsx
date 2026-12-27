import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';

/** A tappable row (the proposal queue's row style) that links to `to`. */
export function RowLink({ to, title, meta }: { to: string; title: ReactNode; meta?: ReactNode }) {
  return (
    <Link className="proposal-row" to={to}>
      <span className="proposal-row-text">
        <span className="proposal-row-title">{title}</span>
        {meta && <span className="muted">{meta}</span>}
      </span>
      <svg className="row-chevron" aria-hidden="true" width="16" height="16" viewBox="0 0 24 24">
        <path
          d="M9 6l6 6-6 6"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    </Link>
  );
}
