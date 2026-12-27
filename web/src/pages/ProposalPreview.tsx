import { useState } from 'react';
import type { PreviewEntity } from '../api/types';
import { ChannelDetails } from './ChannelDetails';
import {
  CODE_LIST_FIELDS,
  codeEntryKey,
  codeEntryLabel,
  FIELD_LABELS,
  languageLabel,
} from './ptvLabels';

/**
 * How the service or channel reads after approval, one language at a
 * time — the same text an Approver would copy into PTV on
 * approve_and_export, and the only readable view of a new service.
 */
export function ProposalPreview({
  entity,
  title = 'Preview after approval',
}: {
  entity: PreviewEntity;
  title?: string;
}) {
  const languages = [
    ...new Set([
      ...(entity.languages ?? []),
      ...Object.keys(entity.names ?? {}),
      ...Object.keys(entity.descriptions ?? {}),
    ]),
  ];
  const [language, setLanguage] = useState(languages[0] ?? 'fi');
  // Only text renders: a malformed stored proposal may hold other values.
  const text = (field: 'names' | 'summaries' | 'descriptions') => {
    const value: unknown = entity[field]?.[language];
    return typeof value === 'string' ? value : undefined;
  };

  return (
    <section>
      <h3>{title}</h3>
      {languages.length > 1 && (
        <div className="segmented" role="group" aria-label="Language">
          {languages.map((code) => (
            <button
              key={code}
              type="button"
              aria-pressed={code === language}
              onClick={() => setLanguage(code)}
            >
              {languageLabel(code)}
            </button>
          ))}
        </div>
      )}
      <h4 className="preview-name">{text('names') ?? <span className="muted">(ei nimeä)</span>}</h4>
      {text('summaries') && <p className="preview-summary">{text('summaries')}</p>}
      {text('descriptions') && <p className="pre">{text('descriptions')}</p>}
      <ChannelDetails entity={entity} language={language} />
      {CODE_LIST_FIELDS.filter((field) => (entity[field]?.length ?? 0) > 0).map((field) => (
        <div key={field}>
          <strong>{FIELD_LABELS[field]}</strong>
          <ul className="tight-list">
            {entity[field]!.map((entry) => (
              <li key={codeEntryKey(entry)} title={entry.uri}>
                {codeEntryLabel(entry)}
              </li>
            ))}
          </ul>
        </div>
      ))}
    </section>
  );
}
