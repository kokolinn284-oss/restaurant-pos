/* Keep the live document chrome (tab title, favicon, home-screen icon, iOS web-app
   title, status-bar colour) in step with the shop name and logo. The install
   manifest itself is regenerated server-side; this covers the running page so the
   owner sees the change without a reload. */

import { api } from './api.js';
import { makePwaIcons } from './imageCompress.js';

function ensureTag(selector, tag) {
  let el = document.querySelector(selector);
  if (!el) {
    el = document.createElement(tag);
    document.head.appendChild(el);
  }
  return el;
}

export function applyBranding({ title, iconUrl, appleIconUrl, webAppTitle, themeColor } = {}) {
  if (typeof document === 'undefined') return;
  if (title) document.title = title;
  if (iconUrl) {
    const link = ensureTag('link[rel="icon"][type="image/png"]', 'link');
    link.setAttribute('rel', 'icon');
    link.setAttribute('type', 'image/png');
    link.setAttribute('sizes', '192x192');
    link.setAttribute('href', iconUrl);
  }
  if (appleIconUrl) ensureTag('link[rel="apple-touch-icon"]', 'link').setAttribute('href', appleIconUrl);
  if (webAppTitle) ensureTag('meta[name="apple-mobile-web-app-title"]', 'meta').setAttribute('content', webAppTitle);
  if (themeColor) ensureTag('meta[name="theme-color"]', 'meta').setAttribute('content', themeColor);
}

/* The cache-busted square PNG when the owner has a custom logo + generated icons,
   otherwise the shipped default. Shared by the POS shell and the public catalog. */
export function brandIconUrl({ version, logo }) {
  if (version) return `/uploads/pwa-icon-192.png?v=${version}`;
  return logo || '/icon-192.png';
}

/* Rebuild the square install PNGs from a logo the owner already saved. A logo uploaded
   before this feature (or whose upload-time icon POST failed) leaves /uploads/pwa-icon-*.png
   missing, so the manifest keeps serving the generic app icon. The image is same-origin, so
   a canvas can rasterize it with no new file pick. Returns the version stamp, or '' on failure. */
export async function ensurePwaIcons(logoUrl) {
  if (!logoUrl) return '';
  const res = await fetch(logoUrl);
  const ct = res.headers.get('content-type') || '';
  if (!res.ok || !/^image\//.test(ct)) throw new Error('logo-not-image');
  const icons = await makePwaIcons(await res.blob());
  const r = await api('/settings/pwa-icons', { method: 'POST', body: JSON.stringify(icons) });
  return r.version || '';
}
