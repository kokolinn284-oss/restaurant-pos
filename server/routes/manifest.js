import { Router } from 'express';
import path from 'node:path';
import fs from 'node:fs';
import { DATA_DIR, getSettings } from '../db.js';

/* Serve the PWA manifests dynamically so an installed app always fetches the shop's
   live name, theme colour and logo icons. Mounted BEFORE express.static(dist) in
   server/index.js, otherwise the static copies in dist/ win and stay stale. Only
   public branding fields are exposed — never auth or private settings. */

const UPLOADS_DIR = path.join(DATA_DIR, 'uploads');

const DEFAULTS = {
  pos: {
    name: 'စည်တော်ကြီး စားသောက်ဆိုင် POS',
    short_name: 'စည်တော်ကြီး',
    description: 'Si Daw Gyi Restaurant point of sale — offline ready',
    start_url: '/',
  },
  catalog: {
    name: 'စည်တော်ကြီး စားသောက်ဆိုင် မီနူး',
    short_name: 'စည်တော်ကြီး',
    description: 'Si Daw Gyi Restaurant menu & mobile ordering',
    start_url: '/#/catalog',
  },
};
const THEME_DEFAULT = '#0e9f6e';
const BACKGROUND = '#eef1f8';

/* Chrome/Android and iOS need exact square PNGs, so when the owner has uploaded a
   logo and the client-side generator has written the two icon files, point the
   manifest at them with a cache-busting version; otherwise fall back to the static
   defaults shipped in client/public. */
function iconList(settings) {
  const custom = String(settings.logo_url || '').trim();
  const ver = String(settings.pwa_icon_version || '').trim() || '1';
  const ready = custom
    && fs.existsSync(path.join(UPLOADS_DIR, 'pwa-icon-192.png'))
    && fs.existsSync(path.join(UPLOADS_DIR, 'pwa-icon-512.png'));
  if (ready) {
    return [
      { src: `/uploads/pwa-icon-192.png?v=${ver}`, sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: `/uploads/pwa-icon-512.png?v=${ver}`, sizes: '512x512', type: 'image/png', purpose: 'any' },
      { src: `/uploads/pwa-icon-512.png?v=${ver}`, sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ];
  }
  return [
    { src: '/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
    { src: '/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
    { src: '/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
  ];
}

function manifestFor(kind) {
  const s = getSettings();
  const base = DEFAULTS[kind];
  const shop = String(s.shop_name || '').trim();
  const manifest = {
    name: shop ? `${shop} · ${kind === 'catalog' ? 'မီနူး' : 'POS'}` : base.name,
    short_name: shop || base.short_name,
    description: base.description,
    start_url: base.start_url,
    display: 'standalone',
    background_color: BACKGROUND,
    theme_color: String(s.theme_color || THEME_DEFAULT),
    lang: 'my',
    icons: iconList(s),
  };
  if (kind === 'catalog') {
    manifest.scope = '/';
    manifest.orientation = 'portrait';
  }
  return manifest;
}

function sendManifest(res, kind) {
  res.set('Content-Type', 'application/manifest+json; charset=utf-8');
  res.set('Cache-Control', 'no-cache, must-revalidate');
  res.send(JSON.stringify(manifestFor(kind)));
}

export const manifestRouter = Router();
manifestRouter.get('/manifest.webmanifest', (req, res) => sendManifest(res, 'pos'));
manifestRouter.get('/manifest-catalog.webmanifest', (req, res) => sendManifest(res, 'catalog'));
