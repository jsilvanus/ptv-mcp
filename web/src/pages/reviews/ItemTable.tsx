import { Link } from 'react-router-dom';
import type { ReviewItem } from '../../api/types';
import { KIND_LABELS, STATUS_LABELS, checkSummary } from './labels';

/**
 * A campaign's items: a grid with aligned columns on computers, rows on
 * phones. Checkboxes (when `selectable`) have their own label, separate from
 * the link to the item.
 */
export function ItemTable({
  tenantId,
  items,
  selectable,
}: {
  tenantId: string;
  items: ReviewItem[];
  selectable?: { selected: Set<string>; toggle(id: string): void };
}) {
  const selectClass = selectable ? ' is-selectable' : '';
  return (
    <div className={`review-table${selectClass}`}>
      <div className="review-table-head" aria-hidden="true">
        {selectable && <span />}
        <span>Content</span>
        <span>Kind</span>
        <span>Reviewer</span>
        <span>Status</span>
        <span>Automated checks</span>
        <span>Proposals</span>
      </div>
      <ul className="row-list review-table-rows">
        {items.map((item) => (
          <li key={item.id} className={`review-table-row${selectClass}`}>
            {selectable && (
              <label className="item-select">
                <input
                  type="checkbox"
                  checked={selectable.selected.has(item.id)}
                  onChange={() => selectable.toggle(item.id)}
                />
                <span className="visually-hidden">Select {item.targetName}</span>
              </label>
            )}
            <div className="item-cells">
              <Link
                className="item-name"
                to={`/tenants/${tenantId}/reviews/items/${item.id}?from=campaign`}
              >
                {item.targetName}
              </Link>
              <span className="item-cell">
                <span className="item-label">Kind: </span>
                {KIND_LABELS[item.targetKind]}
                {item.channelType ? ` (${item.channelType})` : ''}
              </span>
              <span className="item-cell">
                <span className="item-label">Reviewer: </span>
                {item.assigneeName ?? <span className="muted">unassigned</span>}
              </span>
              <span className="item-cell">
                <span className="item-label">Status: </span>
                {STATUS_LABELS[item.status]}
              </span>
              <span className="item-cell">
                <span className="item-label">Checks: </span>
                {item.findings.length === 0 ? 'passed' : checkSummary(item.findings)}
              </span>
              <span className="item-cell">
                <span className="item-label">Proposals: </span>
                {item.proposals.length}
              </span>
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}
