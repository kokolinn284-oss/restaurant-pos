import React, { useState, useRef } from 'react';
import { api } from '../api.js';
import { useI18n } from '../i18n.jsx';
import { Icon, Modal } from './ui.jsx';
import { FOOD_PRESETS } from '../foodPresets.js';
import { compressImage } from '../imageCompress.js';

export function ImagePickerModal({ currentImage, onSelect, onClose, showToast }) {
  const { t, lang } = useI18n();
  const [tab, setTab] = useState('presets'); // 'presets' | 'upload' | 'url'
  const [urlInput, setUrlInput] = useState(currentImage || '');
  const [urlImgErr, setUrlImgErr] = useState(false);
  const [busy, setBusy] = useState(false);
  const [uploadErr, setUploadErr] = useState('');
  const [uploadMeta, setUploadMeta] = useState('');
  const fileInputRef = useRef(null);

  // A photo that already reached the server must not lose its toast to a backdrop click.
  const requestClose = () => { if (!busy) onClose(); };

  const handleFileChange = async (e) => {
    const input = e.target;
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    if (!/^image\/(png|jpe?g|webp)$/.test(file.type)) {
      setUploadErr(t('ပုံဖိုင်သာ ရွေးချယ်ပါ'));
      return;
    }
    if (busy) return;
    setBusy(true);
    setUploadErr('');
    setUploadMeta('');
    try {
      const out = await compressImage(file);
      setUploadMeta(t('ကွန်ပရက်စ်ပြီး — {size}', {
        size: `${Math.max(1, Math.round(out.fromBytes / 1024))} KB → ${Math.max(1, Math.round(out.toBytes / 1024))} KB`
      }));
      const res = await api('/upload', {
        method: 'POST',
        body: JSON.stringify({ data: out.dataUrl, filename: file.name })
      });
      if (!res?.url) throw new Error('no-url');
      onSelect(res.url);
      showToast?.(t('ပုံ တင်ပြီးပါပြီ'));
      onClose();
    } catch (err) {
      const undecodable = err?.message === 'decode' || err?.message === 'encode';
      const detail = lang === 'my' && err?.message && !undecodable && err.message !== 'no-url' ? ` · ${err.message}` : '';
      setUploadErr(err?.offline
        ? t('အော့ဖ်လိုင်းမှာ ပုံတင်၍မရပါ — ချိတ်ဆက်မှု ပြန်ရမှ တင်နိုင်မည်')
        : undecodable
          ? t('ပုံကို ဖတ်ရန် မရပါ — PNG, JPG, WebP ဖိုင်ကိုသာ သုံးပါ')
          : t('ပုံ တင်ရန် မရပါ — ပြန်ကြိုးစားပါ') + detail);
      showToast?.(err?.offline ? t('ချိတ်ဆက်မှု ပြတ်နေသည်') : t('ပုံ တင်ရန် မရပါ — ပြန်ကြိုးစားပါ'));
    } finally {
      setBusy(false);
    }
  };

  const urlBad = !!urlInput.trim() && !/^https?:\/\//i.test(urlInput.trim());

  return (
    <Modal wide title={t('အစားအသောက် ဓာတ်ပုံ ရွေးချယ်ပါ')} onClose={requestClose} footer={<>
      <button className="btn ghost" onClick={requestClose}>{t('မလုပ်တော့')}</button>
      {currentImage && (
        <button className="btn danger" disabled={busy} onClick={() => { onSelect(''); onClose(); }}>
          <Icon name="trash" size={15} /> {t('ပုံဖျက်မည်')}
        </button>
      )}
    </>}>
      <div className="tabs ipk-tabs mb-16">
        <button className={`tab ${tab === 'presets' ? 'on' : ''}`} onClick={() => setTab('presets')}>
          <Icon name="spark" size={15} /> {t('နမူနာ အစားအသောက်ပုံများ')}
        </button>
        <button className={`tab ${tab === 'upload' ? 'on' : ''}`} onClick={() => setTab('upload')}>
          <Icon name="upload" size={15} /> {t('ဖုန်း/ကွန်ပျူတာမှ တင်မည်')}
        </button>
        <button className={`tab ${tab === 'url' ? 'on' : ''}`} onClick={() => setTab('url')}>
          <Icon name="image" size={15} /> {t('ဝဘ်ဆိုဒ် လင့်ခ် (URL)')}
        </button>
      </div>

      {tab === 'presets' && (
        <div className="preset-grid">
          {FOOD_PRESETS.map((p) => {
            const isSelected = currentImage === p.url;
            return (
              <button
                key={p.id}
                type="button"
                className={`preset-card ${isSelected ? 'selected' : ''}`}
                onClick={() => { onSelect(p.url); onClose(); }}
              >
                <img src={p.url} alt={p.name} className="preset-img" />
                <span className="preset-name">{p.name}</span>
                {isSelected && <span className="preset-check"><Icon name="check" size={14} /></span>}
              </button>
            );
          })}
        </div>
      )}

      {tab === 'upload' && (
        <div
          className={`upload-dropzone ${busy ? 'is-busy' : ''}`}
          aria-busy={busy}
          onClick={() => { if (!busy) fileInputRef.current?.click(); }}
        >
          <input
            ref={fileInputRef}
            type="file"
            accept="image/png,image/jpeg,image/webp"
            className="is-hidden"
            onChange={handleFileChange}
          />
          <div className="upload-icon"><Icon name={busy ? 'clock' : 'camera'} size={36} /></div>
          <h4>{busy ? t('ပုံတင်နေပါသည်...') : t('ဓာတ်ပုံ ဖိုင် ရွေးချယ်ရန် နှိပ်ပါ')}</h4>
          <p className="muted small">{t('JPG, PNG, WebP ပုံများ ထည့်သွင်းနိုင်ပါသည်')}</p>
          {uploadMeta && <p className="muted small upload-hint">{uploadMeta}</p>}
          <button type="button" className="btn mt-12" disabled={busy}>
            <Icon name="upload" size={16} /> {t('ပုံဖိုင် ရွေးပါ')}
          </button>
          {uploadErr && <p className="error-text upload-error">{uploadErr}</p>}
        </div>
      )}

      {tab === 'url' && (
        <div className="stack gap-12">
          <label className="field">
            <span>{t('ပုံ URL ထည့်ပါ')}</span>
            <input
              type="url"
              value={urlInput}
              onChange={(e) => { setUrlInput(e.target.value); setUrlImgErr(false); }}
              placeholder="https://example.com/food.jpg"
            />
          </label>
          {urlBad && <p className="error-text url-error">{t('http(s):// ဖြစ်သော ပုံ URL ထည့်ပါ')}</p>}
          {urlInput && !urlBad && (
            <div className="url-preview">
              <span className="muted small">{t('နမူနာကြည့်ရှုရန်')}</span>
              {urlImgErr ? (
                <p className="muted small url-preview-note">{t('ပုံ နမူနာ ပြရန် မရပါ')}</p>
              ) : (
                <img
                  key={urlInput}
                  src={urlInput}
                  alt=""
                  loading="lazy"
                  onLoad={() => setUrlImgErr(false)}
                  onError={() => setUrlImgErr(true)}
                />
              )}
            </div>
          )}
          <button
            type="button"
            className="btn"
            disabled={!urlInput.trim() || urlBad || busy}
            onClick={() => { onSelect(urlInput.trim()); onClose(); }}
          >
            <Icon name="check" size={16} /> {t('အတည်ပြုမည်')}
          </button>
        </div>
      )}
    </Modal>
  );
}
