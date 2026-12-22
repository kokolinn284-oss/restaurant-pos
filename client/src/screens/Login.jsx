import React, { useEffect, useState } from 'react';
import { api } from '../api.js';
import { useI18n } from '../i18n.jsx';
import { Icon, ThemeToggle, LangToggle } from '../components/ui.jsx';

export default function Login({ onLogin }) {
  const { t, isEn } = useI18n();
  const [pin, setPin] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [shop, setShop] = useState({ shop_name: 'စည်တော်ကြီး စားသောက်ဆိုင်', shop_name_en: 'Si Daw Gyi Restaurant' });

  useEffect(() => {
    fetch('/api/shop').then(r => r.json()).then(setShop).catch(() => {});
  }, []);

  const submit = async (value) => {
    if (!value || busy) return;
    setBusy(true);
    try {
      const { staff, token } = await api('/auth/login', { method: 'POST', body: JSON.stringify({ pin: value }) });
      onLogin({ staff, token });
    } catch (e) {
      setErr(e.message);
      setPin('');
    } finally {
      setBusy(false);
    }
  };

  const press = (k) => {
    setErr('');
    if (k === 'back') setPin(p => p.slice(0, -1));
    else if (k === 'ok') submit(pin);
    else {
      const next = pin.length < 4 ? pin + k : pin;
      setPin(next);
      if (next.length === 4) submit(next);
    }
  };

  useEffect(() => {
    const onKeyDown = (e) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const tag = e.target?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (e.key >= '0' && e.key <= '9') {
        e.preventDefault();
        press(e.key);
      } else if (e.key === 'Backspace') {
        e.preventDefault();
        press('back');
      } else if (e.key === 'Enter' && pin.length > 0) {
        e.preventDefault();
        press('ok');
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  });

  const title = isEn ? (shop.shop_name_en || shop.shop_name) : shop.shop_name;
  const sub = isEn ? shop.shop_name : shop.shop_name_en;

  return (
    <div className="login-wrap">
      <div className="login-tools">
        <LangToggle />
        <ThemeToggle />
      </div>

      <div className="login-card">
        <img className={`login-logo${shop.logo_url ? ' is-custom' : ''}`} src={shop.logo_url || '/icon.svg'} alt="" width="74" height="74" />
        <h1>{title}</h1>
        <div className="shop-en">{sub}</div>
        {/* Showcase instance: says the data is fictional, plus whatever PIN note the host typed into
            POS_DEMO_HINT. The PINs are never derived from the seed, because the host changes them. */}
        {shop.demo === true && (
          <div className="login-demo">
            <div className="login-demo-row">
              <span className="demo-chip">{t('နမူနာ')}</span>
              <span className="login-demo-text">{t('ဒီစနစ်သည် နမူနာကြည့်ရှုရန်သာ — ဒေတာအစစ် မဟုတ်ပါ')}</span>
            </div>
            {!!shop.demo_hint && <div className="login-demo-hint">{shop.demo_hint}</div>}
          </div>
        )}
        <p className="muted mt-14">{t('PIN ကို ထည့်ပါ')}</p>

        <div className="pin-dots" aria-label="PIN">
          {[0, 1, 2, 3].map(i => (
            <span key={i} className={`dot-pin ${i < pin.length ? 'filled' : ''}`} />
          ))}
        </div>

        {err && <div className="error-text">{err}</div>}

        <div className="keypad">
          {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map(k => (
            <button key={k} className="key" onClick={() => press(k)}>{k}</button>
          ))}
          <button className="key subtle" onClick={() => press('back')} aria-label={t('ဖျက်')}><Icon name="backspace" size={24} /></button>
          <button className="key" onClick={() => press('0')}>0</button>
          <button className="key go" disabled={busy || !pin} onClick={() => press('ok')}>
            {busy ? '…' : t('ဝင်ရန်')}
          </button>
        </div>

        <div className="login-customer-link" style={{ marginTop: 20, paddingTop: 16, borderTop: '1px solid var(--line)' }}>
          <button
            type="button"
            className="btn ghost full"
            style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8, padding: '10px 14px', borderRadius: 'var(--r-sm)' }}
            onClick={() => { window.location.hash = '#/catalog'; }}
          >
            <Icon name="menu" size={16} />
            <span>{t('အွန်လိုင်းမီနူး ကြည့်ရန်')}</span>
          </button>
        </div>
      </div>
    </div>
  );
}
