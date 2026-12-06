import React, { useEffect, useRef } from 'react';
import { Icon } from './ui.jsx';

// ကတ်ညာဘက်အပေါ်ထောင့် "⋮" မီနူးခလုပ် — နှိပ်မှ လုပ်ဆောင်ချက်များ ပေါ်လာမည်
export default function CardActionMenu({ open, onOpenChange, actions, label, className = '' }) {
  const ref = useRef(null);
  const closeRef = useRef(onOpenChange);
  closeRef.current = onOpenChange;

  useEffect(() => {
    if (!open) return undefined;
    const onDown = (e) => {
      if (ref.current && !ref.current.contains(e.target)) closeRef.current(false);
    };
    const onKey = (e) => {
      if (e.key === 'Escape') closeRef.current(false);
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('touchstart', onDown);
    window.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('touchstart', onDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [open]);

  return (
    <div className={`card-menu${className ? ' ' + className : ''}`} ref={ref}>
      <button
        type="button"
        className={`card-menu-btn${open ? ' open' : ''}`}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={label}
        title={label}
        onClick={(e) => {
          e.stopPropagation();
          onOpenChange(!open);
        }}
      >
        <Icon name="more" size={18} />
      </button>
      {open && (
        <div
          className="card-menu-pop"
          role="menu"
          onClick={(e) => e.stopPropagation()}
          onMouseDown={(e) => e.stopPropagation()}
        >
          {actions.map((a) => (
            <button
              key={a.key}
              type="button"
              role="menuitem"
              className={`card-menu-item${a.danger ? ' danger' : ''}`}
              onClick={(e) => {
                e.stopPropagation();
                onOpenChange(false);
                a.onClick();
              }}
            >
              <Icon name={a.icon} size={15} />
              <span>{a.label}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
