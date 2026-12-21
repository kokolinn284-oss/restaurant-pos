import React from 'react';
import { money, METHOD_KEY } from '../api.js';
import { useI18n } from '../i18n.jsx';
import { shopDateTime } from '../time.js';
import { readReceiptOptions, receiptVars } from '../receipt.js';

export default function Receipt({ order, settings, tableName }) {
  const { t } = useI18n();
  const o = readReceiptOptions(settings || {});
  const items = (order.items || []).filter(i => i.status !== 'cancelled');
  const isProforma = order.status === 'open';
  const typeLabel = order.type === 'dine_in' ? (o.showTable && tableName ? tableName : t('စားပွဲ'))
    : order.type === 'delivery' ? t('ပို့ဆောင်') : t('ပါဆယ်');

  return (
    <div className="receipt-sheet" style={receiptVars(o)}>
      <div className="r-center">
        {o.showLogo && settings.logo_url && <img className="r-logo" src={settings.logo_url} alt="" />}
        <div className="r-shop">{o.headerTitle || settings.shop_name}</div>
        {settings.shop_name_en && <div className="r-small">{settings.shop_name_en}</div>}
        {o.tagline && <div className="r-tagline">{o.tagline}</div>}
        {!o.compact && settings.address && <div className="r-small">{settings.address}</div>}
        {!o.compact && settings.phone && <div className="r-small">☎ {settings.phone}</div>}
        {isProforma && (
          <div className="r-small" style={{
            marginTop: 8, padding: '4px 8px', fontWeight: 700,
            border: '1px dashed currentColor', borderRadius: 4, display: 'inline-block'
          }}>
            {t('** ငွေမရှင်းရသေးပါ (ကြိုတင်ဘေလ်) **')}
          </div>
        )}
      </div>
      <hr />
      <div className="r-row"><span>{t('Order')}</span><span>#{order.order_no}</span></div>
      {o.showStaff && order.staff_name && <div className="r-row"><span>{t('ဝန်ထမ်း')}</span><span>{order.staff_name}</span></div>}
      {o.showCustomer && order.member_name && <div className="r-row"><span>{t('အဖွဲ့ဝင်')}</span><span>{order.member_name}</span></div>}
      <div className="r-row"><span>{t('အမျိုးအစား')}</span><span>{typeLabel}</span></div>
      <div className="r-row"><span>{t('ရက်စွဲ')}</span><span>{shopDateTime(order.closed_at || order.opened_at)}</span></div>
      <hr />
      <table className="r-items">
        <tbody>
          {items.map(it => (
            <tr key={it.id}>
              <td>{it.is_alcohol ? '18+ ' : ''}{t(it.name)}<div className="r-small">× {it.qty}</div>
                {!o.compact && it.modifiers?.length > 0 && <div className="r-small">{it.modifiers.map(m => m.name).join(', ')}</div>}
              </td>
              <td className="r-right">{money(Math.round(it.price * it.qty))}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <hr />
      <div className="r-row"><span>{t('စုစုပေါင်း')}</span><span>{money(order.subtotal)}</span></div>
      {order.discount > 0 && <div className="r-row"><span>{t('လျော့ငွေ')}</span><span>-{money(order.discount)}</span></div>}
      {o.showTax && order.tax > 0 && <div className="r-row"><span>{t('အခွန်')}</span><span>{money(order.tax)}</span></div>}
      {o.showTax && order.service > 0 && <div className="r-row"><span>{t('ဝန်ဆောင်ခ')}</span><span>{money(order.service)}</span></div>}
      {order.points_amount > 0 && <div className="r-row"><span>{t('အမှတ် အသုံးပြု')} ({order.points_used})</span><span>-{money(order.points_amount)}</span></div>}
      <div className="r-row r-total"><span>{t('ကျသင့်ငွေ')}</span><span>{money(order.total)}</span></div>
      {o.showPayments && (order.payments || []).map(p => (
        <div className="r-row" key={p.id}>
          <span>{t(p.method_name || METHOD_KEY[p.method] || p.method)}</span>
          <span>{money(p.tendered && p.tendered > p.amount ? p.tendered : p.amount)}</span>
        </div>
      ))}
      {o.showPayments && order.change_amount > 0 && (
        <div className="r-row"><span>{t('ပြန်အမ်းငွေ')}</span><span>{money(order.change_amount)}</span></div>
      )}
      <hr />
      <div className="r-center r-small">{settings.footer}</div>
      {items.some(i => i.is_alcohol) && (
        <div className="r-center r-small r-alc-note">{t('အရက်ပါဝင်သည် — အသက် ၁၈ နှစ်အောက် မရောင်းချရပါ')}</div>
      )}
      {o.feed > 0 && <div className="r-feed" />}
    </div>
  );
}
