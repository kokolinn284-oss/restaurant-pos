import React, { useEffect } from 'react';
import { Icon } from './ui.jsx';
import { useI18n } from '../i18n.jsx';
import { groupItems, isActive } from '../nav.js';

export function MenuSheet({ items, view, inSettings, badge, onPick, onClose }) {
  const { t } = useI18n();

  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const groups = groupItems(items, { expandSystem: true });

  return (
    <div className="overlay ms-layer"
      onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="ms-sheet" role="dialog" aria-modal="true" aria-label={t('Menu')}>
        <div className="ms-head">
          <span className="ms-grip" aria-hidden="true" />
          <h3>{t('Menu')}</h3>
          <button className="icon-btn ms-close" onClick={onClose} aria-label={t('ပိတ်')}>
            <Icon name="close" size={17} />
          </button>
        </div>
        <div className="ms-body">
          {groups.map(g => (
            <section className="ms-group" key={g.key}>
              <div className="ms-title">{t(g.title)}</div>
              <div className="ms-grid">
                {g.items.map(n => {
                  const count = badge(n.key);
                  const active = isActive(view, n.key, inSettings);
                  return (
                    <button key={n.key} data-ms={n.key} className={`ms-tile ${active ? 'active' : ''}`} onClick={() => onPick(n.key)}>
                      <span className={`ms-ico t-${n.tone}`}><Icon name={n.icon} size={19} /></span>
                      <span className="ms-label">{t(n.label)}</span>
                      {count > 0 && <span className="ms-count">{count}</span>}
                    </button>
                  );
                })}
              </div>
            </section>
          ))}
        </div>
      </div>
    </div>
  );
}