import { METHOD_KEY } from './api.js';

/* The audit trail stores `reason` as the shop's own Burmese prose so it stays searchable, and
   `reason_key` + `reason_args` beside it when code authored that prose. These templates rebuild
   the same line in the reader's language; every key in server/services/audit-reasons.js must
   appear here, otherwise the row falls back to the stored prose. Text a staff member typed is
   data, never a label, so it is passed through untouched. */

const join = (parts) => parts.filter(Boolean).join(' · ');
const fill = (str, map) => str.replace(/\{(\w+)\}/g, (m, k) => (map[k] ?? ''));

export const AUDIT_REASON_TPL = {
  'audit.dish_created': (a, t) => fill(t('အသစ် ထည့် · ဈေးနှုန်း {price}'), { price: a.price }),
  'audit.dish_fields_edited': (a, t) => join((a.fields || []).map((f) => t(f))),
  'audit.dish_price_changed': (a, t) => fill(t('ဈေးနှုန်း {from} → {to}'), { from: a.from, to: a.to }),
  'audit.dish_sale_on': (a, t) => t('ရောင်းချမှု ဖွင့်'),
  'audit.dish_sale_off': (a, t) => t('ရောင်းချမှု ပိတ်'),
  'audit.dish_deleted': (a, t) => t('ဟင်း ဖျက်သိမ်း'),
  'audit.bulk_deleted': (a, t) => t('အစုလိုက် ဖျက်သိမ်း'),
  'audit.bulk_sale_on': (a, t) => t('အစုလိုက် ရောင်းချမှု ဖွင့်'),
  'audit.bulk_sale_off': (a, t) => t('အစုလိုက် ရောင်းချမှု ပိတ်'),
  'audit.price_overridden': (a, t) => fill(t('ပို့လာသည့် ဈေး {from} → သိမ်းသည့် ဈေး {to}'), { from: a.from, to: a.to }),
  'audit.qty_reduced': (a, t) => t('အရေအတွက် လျှော့ချခြင်း'),
  'audit.discount_applied': (a, t) => join([
    fill(t('{pct}% လျှော့'), { pct: a.pct }),
    a.approver ? `${a.approver} ${t('(ဆိုင်ရှင်) အတည်ပြု')}` : ''
  ]),
  'audit.bill_voided': (a, t) => {
    const list = Array.isArray(a.refunds)
      ? a.refunds.map((r) => `${t(METHOD_KEY[r.method] || r.name || r.method || '')} ${Number(r.amount).toLocaleString('en-US')}`).join(', ')
      : String(a.refunds || '');
    return join([
      (a.user || t('ဘီလ်ပယ်ဖျက်ခြင်း')) + (list ? ` [${fill(t('ငွေပြန်အမ်း: {list}'), { list })}]` : ''),
      a.approver ? `${a.approver} ${t('(ဆိုင်ရှင်) အတည်ပြု')}` : ''
    ]);
  },
  'audit.bill_amended': (a, t) => join([
    a.user || t('ဘီလ် ပြင်ဆင်'),
    a.approver ? `${a.approver} ${t('(ဆိုင်ရှင်) အတည်ပြု')}` : ''
  ]),
  'audit.credit_repaid': (a, t) => fill(t('အကြွေး ပြန်ရှင်း · {method}'), { method: t(METHOD_KEY[a.method] || a.method || '') }),
  'audit.stock_move': (a, t) => join([a.type && t(a.type), a.note, a.reason]),
  'audit.stock_count_saved': (a, t) => join([t(a.posted ? 'ရေတွက် တင်ပြီး' : 'ဒရာဖ် သိမ်း'), a.location, a.note]),
  'audit.member_deleted': (a, t) => t('အဖွဲ့ဝင် ဖျက်'),
  'audit.staff_created': (a, t) => fill(t('ဝန်ထမ်း အသစ် ထည့် · {role}'), { role: t(a.role || '') }),
  'audit.staff_changed': (a, t) => join((a.changes || []).map((c) => (
    typeof c === 'string' ? t(c) : fill(t(c.tpl), { from: t(c.from || ''), to: t(c.to || '') })
  ))),
  'audit.settings_changed': (a, t) => join([
    ...(a.names || []).map((n) => t(n)),
    Number(a.rest) > 0 ? fill(t('အခြား {n} ခု'), { n: a.rest }) : ''
  ]),
  'audit.role_perms_updated': (a, t) => t('ရာထူး ခွင့်ပြုချက်များ ပြင်ဆင်ပြီး'),
  'audit.role_perms_reset': (a, t) => t('ရာထူး ခွင့်ပြုချက်များ မူလအတိုင်း ပြန်ဆင့်')
};

export function auditReason(row, t) {
  const prose = String(row?.reason || '');
  const tpl = AUDIT_REASON_TPL[String(row?.reason_key || '')];
  if (!tpl) return prose;
  let args = {};
  try { args = JSON.parse(row.reason_args || '{}'); } catch { return prose; }
  return tpl(args, t) || prose;
}
