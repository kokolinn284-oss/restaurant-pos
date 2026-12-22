import React, { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { api, money, setAuth, setUnauthorizedHandler } from './api.js';
import { setServerOffsetMinutes, shopTime } from './time.js';
import { useI18n } from './i18n.jsx';
import { applyBranding, brandIconUrl, ensurePwaIcons } from './branding.js';
import { bleResume } from './ble.js';
// Hot path (login + selling) loads eagerly; management/book-keeping screens are
// split into per-screen chunks through lazy() so the first paint stays small.
import Login from './screens/Login.jsx';
import Tables from './screens/Tables.jsx';
import Order from './screens/Order.jsx';
const Dashboard = lazy(() => import('./screens/Dashboard.jsx'));
const Kitchen = lazy(() => import('./screens/Kitchen.jsx'));
const MenuAdmin = lazy(() => import('./screens/MenuAdmin.jsx'));
const Inventory = lazy(() => import('./screens/Inventory.jsx'));
const Purchasing = lazy(() => import('./screens/Purchasing.jsx'));
const PurchaseHistory = lazy(() => import('./screens/PurchaseHistory.jsx'));
const Suppliers = lazy(() => import('./screens/Suppliers.jsx'));
const Analytics = lazy(() => import('./screens/Analytics.jsx'));
const AuditLog = lazy(() => import('./screens/AuditLog.jsx'));
const Members = lazy(() => import('./screens/Members.jsx'));
const Expenses = lazy(() => import('./screens/Expenses.jsx'));
const ExpenseCategories = lazy(() => import('./screens/ExpenseCategories.jsx'));
const PaymentMethods = lazy(() => import('./screens/PaymentMethods.jsx'));
const Reports = lazy(() => import('./screens/Reports.jsx'));
const DailySales = lazy(() => import('./screens/DailySales.jsx'));
const Compare = lazy(() => import('./screens/Compare.jsx'));
const CostControl = lazy(() => import('./screens/CostControl.jsx'));
const Performance = lazy(() => import('./screens/Performance.jsx'));
const AlcoholReport = lazy(() => import('./screens/AlcoholReport.jsx'));
const SettingsShop = lazy(() => import('./screens/SettingsShop.jsx'));
const SettingsTables = lazy(() => import('./screens/SettingsTables.jsx'));
const SettingsStaff = lazy(() => import('./screens/SettingsStaff.jsx'));
const SettingsRoles = lazy(() => import('./screens/SettingsRoles.jsx'));
const SettingsPrinter = lazy(() => import('./screens/SettingsPrinter.jsx'));
const ProductCategories = lazy(() => import('./screens/ProductCategories.jsx'));
const ProductUnits = lazy(() => import('./screens/ProductUnits.jsx'));
const CustomerCatalog = lazy(() => import('./screens/CustomerCatalog.jsx'));
const StockMovements = lazy(() => import('./screens/StockMovements.jsx'));
const ReorderSuggestions = lazy(() => import('./screens/ReorderSuggestions.jsx'));
const ExpiringItems = lazy(() => import('./screens/ExpiringItems.jsx'));
const Shifts = lazy(() => import('./screens/Shifts.jsx'));
const Credits = lazy(() => import('./screens/Credits.jsx'));
const Promotions = lazy(() => import('./screens/Promotions.jsx'));
const MenuCategories = lazy(() => import('./screens/MenuCategories.jsx'));
import CalculatorModal from './components/CalculatorModal.jsx';
import { Icon, ThemeToggle, LangToggle, Modal, Field, Empty, ConfirmDialog } from './components/ui.jsx';
import { MenuSheet } from './components/MenuSheet.jsx';
import {
  NAV, MOBILE_NAV, ROLE_KEY, GROUP_KEYS,
  navFor, groupsFor, findNav, isActive, isSettingsKey, keyAllowed, actionAllowed
} from './nav.js';
import {
  getDrafts, subscribeDrafts, subscribeStorageError, pendingCount, syncDrafts, cacheBootstrap, getCachedBootstrap, removeDraft
} from './offline.js';

export default function App() {
  const { t, isEn } = useI18n();
  const [session, setSession] = useState(() => {
    try { return JSON.parse(localStorage.getItem('pos_auth')); } catch { return null; }
  });
  const staff = session?.staff || null;
  const [data, setData] = useState(null);
  const [view, setView] = useState('tables');
  const [orderId, setOrderId] = useState(null);
  const [toast, setToast] = useState('');
  const [online, setOnline] = useState(() => typeof navigator === 'undefined' ? true : navigator.onLine !== false);
  const [liveTick, setLiveTick] = useState(0);
  const [pendingDiscard, setPendingDiscard] = useState(null);
  const [navOpen, setNavOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [openGroup, setOpenGroup] = useState(() => {
    const stored = localStorage.getItem('pos_nav_group');
    return GROUP_KEYS.has(stored) ? stored : 'work';
  });
  const [navFolded, setNavFolded] = useState(() => new Set());
  const [narrow, setNarrow] = useState(() => window.matchMedia('(max-width: 980px)').matches);
  const [sideCollapsed, setSideCollapsed] = useState(() => localStorage.getItem('pos_side_collapsed') === '1');
  const [userOpen, setUserOpen] = useState(false);
  const [calcOpen, setCalcOpen] = useState(false);
  const [drafts, setDrafts] = useState(() => getDrafts());
  const [syncing, setSyncing] = useState(false);
  const [syncOpen, setSyncOpen] = useState(false);
  const [shiftOpen, setShiftOpen] = useState(false);
  const [shiftCash, setShiftCash] = useState('');
  const [shiftBusy, setShiftBusy] = useState(false);
  const [navHidden, setNavHidden] = useState(false);
  const [navEdges, setNavEdges] = useState({ above: false, more: false });
  const toastTimer = useRef(null);
  const syncBusy = useRef(false);
  const lastAutoSync = useRef(0);
  const shiftPrompted = useRef(false);
  const navHideTimer = useRef(null);
  const navRef = useRef(null);
  const tRef = useRef(t);

  const showToast = useCallback((msg) => {
    setToast(msg);
    clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(''), 2600);
  }, []);

  const logout = useCallback(() => {
    api('/auth/logout', { method: 'POST' }).catch(() => {});
    localStorage.removeItem('pos_auth');
    setSession(null);
    setData(null);
    setOrderId(null);
    setNavOpen(false);
    setUserOpen(false);
    shiftPrompted.current = false;
    setShiftOpen(false);
  }, []);

  useEffect(() => { setAuth(session); }, [session]);
  useEffect(() => { setUnauthorizedHandler(logout); }, [logout]);
  useEffect(() => subscribeDrafts(setDrafts), []);
  useEffect(() => subscribeStorageError(showToast), [showToast]);

  useEffect(() => {
    if (!navOpen && !userOpen) return;
    const onKey = (e) => { if (e.key === 'Escape') { setNavOpen(false); setUserOpen(false); } };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [navOpen, userOpen]);

  useEffect(() => {
    const mq = window.matchMedia('(max-width: 980px)');
    let last = window.scrollY;
    const reveal = () => {
      clearTimeout(navHideTimer.current);
      setNavHidden(false);
    };
    const onScroll = () => {
      if (!mq.matches) { reveal(); return; }
      const y = window.scrollY;
      const dy = y - last;
      last = y;
      clearTimeout(navHideTimer.current);
      if (y < 24) { setNavHidden(false); return; }
      if (dy > 6) setNavHidden(true);
      else if (dy < -6) setNavHidden(false);
      navHideTimer.current = setTimeout(() => setNavHidden(false), 520);
    };
    const onResize = () => { if (!mq.matches) reveal(); };
    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', onResize);
    return () => {
      window.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', onResize);
      clearTimeout(navHideTimer.current);
    };
  }, []);

  useEffect(() => {
    clearTimeout(navHideTimer.current);
    setNavHidden(false);
  }, [view, orderId]);

  useEffect(() => {
    localStorage.removeItem('pos_nav_groups');
    localStorage.setItem('pos_nav_group', openGroup);
  }, [openGroup]);

  // the phone drawer shows every group at once, so width decides the accordion mode
  useEffect(() => {
    const mq = window.matchMedia('(max-width: 980px)');
    const onMq = () => setNarrow(mq.matches);
    onMq();
    mq.addEventListener('change', onMq);
    return () => mq.removeEventListener('change', onMq);
  }, []);

  // folding in the drawer is a transient tap: reopening it always shows every group
  useEffect(() => {
    if (navOpen) setNavFolded((prev) => (prev.size ? new Set() : prev));
  }, [navOpen]);

  // one group open at a time; the open group follows the route on navigation
  const navGroupView = useRef('');
  useEffect(() => {
    if (!staff || navGroupView.current === view) return;
    navGroupView.current = view;
    const groups = groupsFor(staff.role, data?.role_permissions || null);
    const owner = groups.find((g) => g.items.some((n) => isActive(view, n.key)));
    setOpenGroup(owner ? owner.key : 'work');
    setNavFolded((prev) => (prev.size ? new Set() : prev));
  }, [view, staff, data?.role_permissions]);

  // keep the active sidebar item in view and flag items hidden below the fold
  useEffect(() => {
    const nav = navRef.current;
    if (!nav) return;
    const box = nav.getBoundingClientRect();
    const reveal = (el, pad = 6) => {
      if (!el) return;
      const r = el.getBoundingClientRect();
      if (r.top < box.top) nav.scrollTop -= box.top - r.top + pad;
      else if (r.bottom > box.bottom) nav.scrollTop += r.bottom - box.bottom + pad;
    };
    reveal(nav.querySelector('.nav-btn.active'));
    const sync = () => setNavEdges(prev => {
      const above = nav.scrollTop > 4;
      const more = nav.scrollHeight - nav.clientHeight - nav.scrollTop > 6;
      return prev.above === above && prev.more === more ? prev : { above, more };
    });
    sync();
    nav.addEventListener('scroll', sync, { passive: true });
    const ro = new ResizeObserver(sync);
    ro.observe(nav);
    return () => { nav.removeEventListener('scroll', sync); ro.disconnect(); };
  }, [view, openGroup, sideCollapsed, staff?.id, narrow, navFolded]);

  const reload = useCallback(async () => {
    try {
      const d = await api('/bootstrap');
      setServerOffsetMinutes(d.server_tz_offset_minutes);
      setData(d);
      cacheBootstrap(d);
      setOnline(true);
      return d;
    } catch (e) {
      if (e.status === 401) logout();
      else {
        setOnline(false);
        setData(prev => prev || getCachedBootstrap());
      }
      return null;
    }
  }, [logout]);

  const runSync = useCallback(async (silent = false) => {
    if (syncBusy.current) return { busy: true, synced: 0, failed: 0 };
    if (!getDrafts().some(d => d.status === 'paid' && d.items.length)) {
      if (!silent) {
        await reload();
        showToast(tRef.current('Sync လုပ်ရန် အော်ဒါ မရှိပါ'));
      }
      return { synced: 0, failed: 0 };
    }
    syncBusy.current = true;
    setSyncing(true);
    try {
      const r = await syncDrafts(api);
      if (r.fatal?.status === 401) { logout(); return r; }
      if (r.fatal?.offline) setOnline(false);
      if (r.synced || !r.failed) await reload();
      if (r.synced) showToast(`${r.synced} ${tRef.current('အော်ဒါ sync ပြီးပါပြီ')}`);
      else if (r.failed) showToast(tRef.current('Sync မအောင်သော အော်ဒါ ရှိပါသည် — အသေးစိတ် စစ်ပါ'));
      else if (!silent) showToast(tRef.current('Sync ပြီးပါပြီ'));
      return r;
    } finally {
      syncBusy.current = false;
      setSyncing(false);
    }
  }, [reload, showToast, logout]);

  useEffect(() => {
    const onOnline = () => {
      setOnline(true);
      reload().then(d => { if (d) runSync(true); });
    };
    const onOffline = () => setOnline(false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, [reload, runSync]);

  useEffect(() => {
    if (!staff || !data || !online) return;
    if (!getDrafts().some(d => d.status === 'paid' && d.items.length)) return;
    if (Date.now() - lastAutoSync.current < 30000) return;
    lastAutoSync.current = Date.now();
    runSync(true);
  }, [data, online, staff, runSync]);

  useEffect(() => {
    if (!staff || !session?.token) return;
    let alive = true;
    const tick = (live) => {
      if (!alive) return;
      if (live) setLiveTick(n => n + 1);
      reload();
    };
    tick(false);
    const timer = setInterval(() => tick(false), 25000);
    let es;
    let sseTimer = null;
    const onLive = () => {
      // Coalesce bursts of SSE events (e.g. rapid item taps) into one bootstrap refresh.
      if (sseTimer) return;
      sseTimer = setTimeout(() => {
        sseTimer = null;
        tick(true);
      }, 300);
    };
    try {
      es = new EventSource(`/api/events?token=${encodeURIComponent(session.token)}`);
      es.onmessage = onLive;
    } catch {}
    return () => { alive = false; clearInterval(timer); if (sseTimer) clearTimeout(sseTimer); if (es) es.close(); };
  }, [staff, session?.token, reload]);

  useEffect(() => {
    if (!staff || !data) return;
    if (staff.role === 'waiter' || data.shift || shiftPrompted.current) return;
    shiftPrompted.current = true;
    setShiftCash('');
    setShiftOpen(true);
  }, [staff, data]);

  const submitOpenShift = async () => {
    if (shiftBusy) return;
    setShiftBusy(true);
    try {
      await api('/shifts/open', { method: 'POST', body: JSON.stringify({ opening_cash: Math.max(0, Number(shiftCash) || 0) }) });
      setShiftOpen(false);
      await reload();
      showToast(t('ဆိုင်ဖွင့်ပြီးပါပြီ'));
    } catch (e) {
      showToast(e.message);
    } finally {
      setShiftBusy(false);
    }
  };

  const login = (sessionData) => {
    localStorage.setItem('pos_auth', JSON.stringify(sessionData));
    shiftPrompted.current = false;
    setSession(sessionData);
  };

  useEffect(() => {
    if (!staff) return;
    const perms = data?.role_permissions || null;
    if (view !== 'order' && !keyAllowed(staff.role, perms, view)) setView('tables');
  }, [staff, view, data]);

  const [route, setRoute] = useState(() => {
    const h = window.location.hash || '';
    if (h.startsWith('#/catalog') || window.location.search.includes('catalog')) return 'catalog';
    return '';
  });

  useEffect(() => {
    const onHash = () => {
      const h = window.location.hash || '';
      if (h.startsWith('#/catalog') || window.location.search.includes('catalog')) {
        setRoute('catalog');
      } else {
        setRoute('');
      }
    };
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  useEffect(() => {
    if (!data) return;
    if (route === 'catalog' || view === 'catalog') return;
    const s = data.settings || {};
    applyBranding({
      title: s.shop_name ? `${s.shop_name} · POS` : undefined,
      iconUrl: brandIconUrl({ version: s.pwa_icon_version, logo: s.logo_url }),
      appleIconUrl: brandIconUrl({ version: s.pwa_icon_version, logo: s.logo_url }),
      webAppTitle: s.shop_name || undefined,
      themeColor: s.theme_color || undefined,
    });
  }, [data, route, view]);

  /* Android severs the printer's GATT link whenever the PWA is backgrounded or the
     screen locks (aggressive on Honor MagicOS), so resume it on return to the
     foreground rather than on the next print press. */
  const printerMode = data?.settings?.printer_mode || 'browser';
  useEffect(() => {
    if (printerMode !== 'bluetooth') return undefined;
    const onFocus = () => bleResume();
    document.addEventListener('visibilitychange', onFocus);
    return () => document.removeEventListener('visibilitychange', onFocus);
  }, [printerMode]);

  /* Owner/manager only: if a logo is saved but the square install PNGs were never
     generated (uploaded before the branding feature, or the upload-time POST failed),
     rebuild them once on boot so the manifest starts serving the shop logo without the
     owner having to open Settings. Best-effort and silent; the phone PWA still needs a
     remove + re-add to pick up the refreshed icon. */
  const iconHealed = useRef(false);
  useEffect(() => {
    if (iconHealed.current || !staff) return;
    if (staff.role !== 'owner' && staff.role !== 'manager') return;
    const s = data?.settings || {};
    if (s.logo_url && !s.pwa_icon_version) {
      iconHealed.current = true;
      ensurePwaIcons(s.logo_url).then((v) => { if (v) reload(); }).catch(() => {});
    }
  }, [staff, data]);

  if (route === 'catalog') {
    return (
      <Suspense fallback={<AppSkeleton />}>
        <CustomerCatalog />
      </Suspense>
    );
  }

  if (!staff) return <Login onLogin={login} />;

  const openOrder = (id) => { setOrderId(id); setView('order'); setNavOpen(false); setUserOpen(false); };
  const goto = (key) => {
    setView(key);
    if (key !== 'order') setOrderId(null);
    setNavOpen(false);
    setMenuOpen(false);
    setUserOpen(false);
  };
  const toggleSide = () => setSideCollapsed(v => {
    const next = !v;
    localStorage.setItem('pos_side_collapsed', next ? '1' : '0');
    return next;
  });

  const settings = data?.settings || {};
  const rolePermissions = data?.role_permissions || null;
  const navItems = navFor(staff.role, rolePermissions);
  const navGroups = groupsFor(staff.role, rolePermissions);
  const toggleGroup = (gKey) => {
    if (narrow) {
      setNavFolded(prev => {
        const next = new Set(prev);
        if (next.has(gKey)) next.delete(gKey); else next.add(gKey);
        return next;
      });
      return;
    }
    const next = openGroup === gKey ? '' : gKey;
    setOpenGroup(next);
  };
  const shopName = isEn ? (settings.shop_name_en || 'Si Daw Gyi Restaurant') : (settings.shop_name || 'စည်တော်ကြီး စားသောက်ဆိုင်');
  const shopSub = isEn ? (settings.shop_name || 'စည်တော်ကြီး စားသောက်ဆိုင်') : (settings.shop_name_en || 'Si Daw Gyi Restaurant');
  const pageNav = view === 'order' ? NAV[0] : (findNav(view) || NAV[0]);
  const inSettings = isSettingsKey(view);
  const roleLabel = t(ROLE_KEY[staff.role] || 'ကောင်တာ');
  const badge = (key) => {
    if (!data) return 0;
    if (key === 'tables') return data.openOrders?.length || 0;
    if (key === 'kitchen') {
      if (Array.isArray(data.stationCounts) && data.stationCounts.length) {
        return data.stationCounts.reduce((s, c) => s + (Number(c.c) || 0), 0);
      }
      return (data.kitchenCount || 0) + (data.barCount || 0);
    }
    if (key === 'sales') return data.todayOrderCount || 0;
    if (key === 'inventory') return data.lowStockCount || 0;
    return 0;
  };

  const pendingSync = pendingCount(drafts);
  const localOpen = drafts.filter(d => d.status === 'open').length;

  const discardDraft = (key) => setPendingDiscard(key);
  const confirmDiscardDraft = () => {
    const key = pendingDiscard;
    if (!key) return;
    removeDraft(key);
    setPendingDiscard(null);
    if (orderId === key) { setOrderId(null); setView('tables'); }
    showToast(t('ဖျက်ပြီးပါပြီ'));
  };

  const renderView = () => {
    if (!data) return <AppSkeleton />;
    if (view === 'order' && orderId) {
      return <Order orderId={orderId} data={data} reload={reload} showToast={showToast} openOrder={openOrder}
        online={online} drafts={drafts} syncNow={runSync} staff={staff}
        go={goto} canMembers={keyAllowed(staff.role, rolePermissions, 'members')}
        onBack={() => { setOrderId(null); setView('tables'); }} />;
    }
    switch (view) {
      case 'dashboard': return <Dashboard data={data} go={goto} />;
      case 'catalog': return <CustomerCatalog onBackToPos={() => goto('dashboard')} />;
      case 'kitchen': return <Kitchen data={data} liveTick={liveTick} reload={reload} showToast={showToast} />;
      case 'menu': return <MenuAdmin data={data} reload={reload} showToast={showToast} />;
      case 'inventory': return <Inventory reload={reload} showToast={showToast} go={goto} />;
      case 'purchasing': return <Purchasing staff={staff} showToast={showToast} go={goto} />;
      case 'purchase-history': return <PurchaseHistory showToast={showToast} go={goto} />;
      case 'suppliers': return <Suppliers staff={staff} showToast={showToast} go={goto} />;
      case 'analytics': return <Analytics showToast={showToast} go={goto} />;
      case 'audit': return <AuditLog staff={staff} showToast={showToast} go={goto} />;
      case 'members': return <Members data={data} staff={staff} reload={reload} showToast={showToast} go={goto} />;
      case 'credits': return <Credits data={data} staff={staff} reload={reload} showToast={showToast} go={goto} />;
      case 'promotions': return <Promotions reload={reload} showToast={showToast} />;
      case 'menu-categories': return <MenuCategories showToast={showToast} go={goto} reload={reload} />;
      case 'stock-moves': return <StockMovements showToast={showToast} />;
      case 'reorder': return <ReorderSuggestions showToast={showToast} go={goto} />;
      case 'expiring': return <ExpiringItems showToast={showToast} />;
      case 'shifts': return <Shifts showToast={showToast} />;
      case 'expenses': return <Expenses staff={staff} reload={reload} showToast={showToast} />;
      case 'product-categories': return <ProductCategories showToast={showToast} />;
      case 'product-units': return <ProductUnits showToast={showToast} />;
      case 'expensecats': return <ExpenseCategories staff={staff} showToast={showToast} />;
      case 'payments': return <PaymentMethods staff={staff} showToast={showToast} />;
      case 'sales': return <DailySales data={data} staff={staff} showToast={showToast}
        billPerms={{ edit: actionAllowed(staff.role, rolePermissions, 'sales', 'edit'), del: actionAllowed(staff.role, rolePermissions, 'sales', 'delete') }} />;
      case 'compare': return <Compare staff={staff} showToast={showToast} />;
      case 'costs': return <CostControl staff={staff} showToast={showToast} />;
      case 'performance': return <Performance staff={staff} showToast={showToast} />;
      case 'alcohol': return <AlcoholReport staff={staff} showToast={showToast} />;
      case 'reports': return <Reports data={data} showToast={showToast} />;
      case 'settings': return <SettingsShop data={data} reload={reload} showToast={showToast} onLogout={logout} />;
      case 'settings-tables': return <SettingsTables data={data} reload={reload} showToast={showToast} onLogout={logout} />;
      case 'settings-staff': return <SettingsStaff data={data} reload={reload} showToast={showToast} onLogout={logout} />;
      case 'settings-roles': return <SettingsRoles data={data} reload={reload} showToast={showToast} />;
      case 'settings-printer': return <SettingsPrinter data={data} reload={reload} showToast={showToast} onLogout={logout} go={goto} />;
      default:
        return <Tables data={data} openOrder={openOrder} reload={reload} showToast={showToast} staff={staff}
          online={online} drafts={drafts} syncNow={runSync} />;
    }
  };

  return (
    <div className={`app ${view === 'order' ? 'in-order' : ''} ${navOpen ? 'nav-open' : ''} ${sideCollapsed ? 'side-collapsed' : ''}`}>
      {navOpen && <div className="nav-scrim" onClick={() => setNavOpen(false)} />}

      <aside className={`sidebar ${navOpen ? 'open' : ''} ${navEdges.above ? 'nav-above' : ''} ${navEdges.more ? 'nav-more' : ''}`}>
        <div className="brand">
          <div className="brand-top">
            <img className={`brand-mark${settings.logo_url ? ' is-custom' : ''}`} src={settings.logo_url || '/icon.svg'} alt="" width="40" height="40" />
            <div className="brand-text">
              <div className="brand-name">{shopName}</div>
              <div className="brand-sub"><span className="brand-dot" aria-hidden="true" />{shopSub}</div>
            </div>
          </div>
          <button className="side-collapse" onClick={toggleSide}
            title={sideCollapsed ? t('ဘေးဘား ဖွင့်') : t('ဘေးဘား ပိတ်')}
            aria-label={sideCollapsed ? t('ဘေးဘား ဖွင့်') : t('ဘေးဘား ပိတ်')}
            aria-expanded={!sideCollapsed} aria-controls="sidebar-nav">
            <Icon name={sideCollapsed ? 'chevronRight' : 'chevronLeft'} size={15} />
          </button>
          <button className="sidebar-close" onClick={() => setNavOpen(false)} aria-label={t('ပိတ်')}>
            <Icon name="close" size={18} />
          </button>
        </div>

        <nav id="sidebar-nav" ref={navRef}>
          {navGroups.map((g, i) => {
            const isGroupOpen = sideCollapsed || (narrow ? !navFolded.has(g.key) : openGroup === g.key);
            const isCurrent = g.items.some(n => isActive(view, n.key));
            return (
            <div id={`nav-group-${g.key}`} className={`nav-group ${g.key}${g.system ? ' system' : ''} ${i === navGroups.length - 1 ? 'nav-group-last' : ''} ${isGroupOpen ? 'is-open' : ''} ${isCurrent ? 'is-current' : ''}`} key={g.key}>
              <button type="button" className="nav-cap-btn" aria-expanded={isGroupOpen}
                aria-controls={`nav-group-${g.key}`} onClick={() => toggleGroup(g.key)}>
                <span>{t(g.title)}</span>
                <span className="nav-cap-chev" aria-hidden="true"><Icon name="chevronRight" size={12} /></span>
              </button>
              {isGroupOpen && g.items.map(n => {
                const active = isActive(view, n.key);
                return (
                  <button key={n.key} data-nav={n.key}
                    className={`nav-btn ${active ? 'active' : ''}`}
                    onClick={() => goto(n.key)} title={t(n.label)}
                    aria-current={active ? 'page' : undefined}>
                    <span className={`ni t-${n.tone}`}><Icon name={n.icon} size={17} /></span>
                    <span className="nav-label">{t(n.label)}</span>
                    {badge(n.key) > 0 && <span className={`nav-count ${n.key === 'sales' ? 'is-info' : ''}`}>{badge(n.key)}</span>}
                  </button>
                );
              })}
            </div>
            );
          })}
        </nav>

        <div className="sidebar-foot">
          <div className="profile">
            <div className="avatar">{(staff.name || '?').slice(0, 1)}</div>
            <div className="profile-text">
              <strong>{staff.name}</strong>
              <span>{roleLabel}</span>
            </div>
          </div>
          <button className="icon-btn side-logout" onClick={logout} title={t('အကောင့် ထွက်')} aria-label={t('အကောင့် ထွက်')}>
            <Icon name="logout" size={17} />
          </button>
        </div>
      </aside>

      <div className="main">
        <header className={`topbar ${view === 'order' ? 'order-mode' : ''}`}>
          <div className="topbar-left">
            <button className="icon-btn menu-btn mobile-only" onClick={() => setNavOpen(true)} aria-label={t('မီနူး')}>
              <Icon name="menu" />
            </button>
            {view === 'order' ? (
              <button className="icon-btn" onClick={() => { setOrderId(null); setView('tables'); }} aria-label={t('နောက်သို့')}>
                <Icon name="back" />
              </button>
            ) : (
              <span className={`ctx-ico t-${pageNav.tone}`}><Icon name={pageNav.icon} size={17} /></span>
            )}
            <div className="page-id">
              <div className="page-title">
                {view === 'order' ? t('အရောင်း') : (
                  <>
                    <span className="pt-full">{t(pageNav.label)}</span>
                    <span className="pt-short">{t(pageNav.short)}</span>
                  </>
                )}
              </div>
              <div className="page-sub">
                <span className="role-chip" title={`${staff.name} · ${roleLabel}`}>
                  <span className={`rc-dot ${staff.role}`} aria-hidden="true" />
                  {roleLabel}
                </span>
                {/* A public showcase instance (POS_DEMO=1): says in one word that nothing here is a
                    real shop, so a screenshot cannot be passed off as the owner's numbers. */}
                {data?.demo === true && (
                  <span className="demo-chip" title={t('ဒီစနစ်သည် နမူနာကြည့်ရှုရန်သာ — ဒေတာအစစ် မဟုတ်ပါ')}>
                    {t('နမူနာ')}
                  </span>
                )}
              </div>
            </div>
          </div>
          <div className="topbar-right">
            <div className="tb-status">
              {drafts.length > 0 && (
                <button className={`sync-pill ${pendingSync > 0 ? 'has-pending' : ''}`} onClick={() => setSyncOpen(true)}
                  title={t('အော့ဖ်လိုင်း အော်ဒါများ')}>
                  <Icon name="wifi" size={14} />
                  <span className="txt">
                    {pendingSync > 0 ? `${pendingSync} ${t('sync စောင့်')}` : `${localOpen} ${t('local အော်ဒါ')}`}
                  </span>
                </button>
              )}
              <span className={`conn ${online ? '' : 'offline'}`} title={online ? t('ချိတ်ဆက်ထားသည်') : t('ချိတ်ဆက်မှု ပြတ်နေသည်')}>
                <Icon name="wifi" size={15} />
                <span className="txt">{online ? t('ချိတ်ဆက်ထားသည်') : t('ချိတ်ဆက်မှု ပြတ်နေသည်')}</span>
              </span>
            </div>
            <span className="tb-sep" aria-hidden="true" />
            <div className="tb-actions">
              <button
                className="icon-btn calc-launch-btn"
                onClick={() => setCalcOpen(true)}
                title={t('ဂဏန်းတွက်စက်')}
                aria-label={t('ဂဏန်းတွက်စက်')}
              >
                <Icon name="calculator" size={17} />
                <span className="calc-pill-txt desktop-only">{t('တွက်ချက်')}</span>
              </button>
              <LangToggle />
              <ThemeToggle className="tone-gold" />
              <div className="user-menu">
                <button className="avatar-tile" onClick={() => setUserOpen(v => !v)}
                  aria-haspopup="menu" aria-expanded={userOpen} title={staff.name}>
                  {(staff.name || '?').slice(0, 1)}
                </button>
                {userOpen && (
                  <>
                    <div className="user-scrim" onClick={() => setUserOpen(false)} />
                    <div className="user-pop" role="menu">
                      <div className="up-head">
                        <div className="avatar">{(staff.name || '?').slice(0, 1)}</div>
                        <div className="profile-text">
                          <strong>{staff.name}</strong>
                          <span>{roleLabel}</span>
                        </div>
                      </div>
                      <button className="up-item danger" role="menuitem" onClick={logout}>
                        <Icon name="logout" size={16} /> {t('အကောင့် ထွက်')}
                      </button>
                    </div>
                  </>
                )}
              </div>
            </div>
          </div>
        </header>

        {(!online || pendingSync > 0) && (
          <div className={`offline-bar ${online ? 'pending' : 'offline'}`} role="status">
            <span className="ob-dot" />
            <span className="ob-text">
              {online
                ? `${pendingSync} ${t('အော်ဒါ sync စောင့်ဆိုင်းနေသည်')}`
                : t('အော့ဖ်လိုင်း — အရောင်းဆက်လုပ်နိုင်သည်၊ ချိတ်ဆက်မှု ပြန်ရချိန် အလိုအလျောက် sync လုပ်ပါမယ်')}
            </span>
            {online && pendingSync > 0 && (
              <button className="ob-btn" disabled={syncing} onClick={() => runSync()}>
                {syncing ? t('Sync လုပ်နေသည်…') : t('Sync လုပ်မည်')}
              </button>
            )}
            <button className="ob-link" onClick={() => setSyncOpen(true)}>{t('ကြည့်မည်')}</button>
          </div>
        )}

        {data && !data.shift && staff.role !== 'waiter' && (
          <div className="offline-bar shift" role="status">
            <span className="ob-dot" />
            <span className="ob-text">{t('ဆိုင်မဖွင့်ရသေးပါ — ငွေရှင်းမီ ဆိုင်ဖွင့်ပါ')}</span>
            <button className="ob-btn" onClick={() => { setShiftCash(''); setShiftOpen(true); }}>{t('ဆိုင်ဖွင့်မည်')}</button>
          </div>
        )}

        <main className="content">
          <div className="view-anim" key={`${view}-${orderId || ''}`}>
            <ScreenErrorBoundary resetKey={`${view}-${orderId || ''}`}>
              <Suspense fallback={<AppSkeleton />}>{renderView()}</Suspense>
            </ScreenErrorBoundary>
          </div>
        </main>
      </div>

      <nav className={`bottom-nav ${navHidden ? 'nav-hidden' : ''}`}>
        {(MOBILE_NAV[staff.role] || MOBILE_NAV.cashier)
          .map(k => navItems.find(x => x.key === k))
          .filter(Boolean).map(n => (
          <button key={n.key} data-bn={n.key}
            className={`bn-item t-${n.tone} ${isActive(view, n.key) ? 'active' : ''}`}
            onClick={() => goto(n.key)} aria-label={t(n.label)} aria-current={view === n.key ? 'page' : undefined}>
            <span className="bi"><Icon name={n.icon} size={20} /></span>
            <span className="bl">{t(n.short)}</span>
            {badge(n.key) > 0 && <span className="nav-count">{badge(n.key)}</span>}
          </button>
        ))}
        <button data-bn="more" className={`bn-item t-slate ${menuOpen || inSettings || !navItems.some(x => x.key === view && (MOBILE_NAV[staff.role] || MOBILE_NAV.cashier).includes(view)) ? 'active' : ''}`}
          onClick={() => setMenuOpen(true)} aria-label={t('Menu')} aria-haspopup="dialog" aria-expanded={menuOpen}>
          <span className="bi"><Icon name="menu" size={20} /></span>
          <span className="bl">{t('Menu')}</span>
        </button>
      </nav>

      {menuOpen && (
        <MenuSheet
          items={navItems}
          view={view}
          badge={badge}
          onPick={goto}
          onClose={() => setMenuOpen(false)}
        />
      )}

      {calcOpen && <CalculatorModal isOpen={calcOpen} onClose={() => setCalcOpen(false)} />}
      {shiftOpen && (
        <Modal title={t('ဆိုင် ဖွင့်')} onClose={() => setShiftOpen(false)} footer={<>
          <button className="btn ghost" onClick={() => setShiftOpen(false)}>{t('မလုပ်တော့')}</button>
          <button className="btn" disabled={shiftBusy} onClick={submitOpenShift}>{t('ဖွင့်မည်')}</button>
        </>}>
          <p className="hint mt-0">{t('ဆိုင်မဖွင့်ရသေးပါ — ငွေရှင်းမီ ဆိုင်ဖွင့်ပါ')}</p>
          <Field label={t('အစ လက်ကျန်ငွေ')}>
            <input type="number" min="0" value={shiftCash} onChange={e => setShiftCash(e.target.value)} placeholder="0" autoFocus />
          </Field>
        </Modal>
      )}
      {syncOpen && (
        <SyncPanel drafts={drafts} online={online} syncing={syncing}
          onSync={runSync} onClose={() => setSyncOpen(false)}
          onOpen={(key) => { setSyncOpen(false); openOrder(key); }}
          onRemove={discardDraft} />
      )}
      {pendingDiscard && (
        <ConfirmDialog
          title={t('အော့ဖ်လိုင်း order ဖျက်မည်')}
          message={t('ဒီ အော့ဖ်လိုင်း order ကို ဖျက်မှာ သေချာပါသလား?')}
          confirmLabel={t('ဖျက်')}
          onConfirm={confirmDiscardDraft}
          onCancel={() => setPendingDiscard(null)}
        />
      )}
      {toast && <div className="toast">{toast}</div>}
    </div>
  );
}

function SyncPanel({ drafts, online, syncing, onSync, onClose, onOpen, onRemove }) {
  const { t } = useI18n();
  const paidCount = drafts.filter(d => d.status === 'paid').length;
  return (
    <Modal title={t('အော့ဖ်လိုင်း အော်ဒါများ')} wide onClose={onClose} footer={<>
      <button className="btn ghost" onClick={onClose}>{t('ပိတ်')}</button>
      <button className="btn" disabled={!online || syncing || !paidCount} onClick={() => onSync()}>
        <Icon name="wifi" size={16} />
        {syncing ? t('Sync လုပ်နေသည်…') : `${t('Sync လုပ်မည်')}${paidCount ? ` (${paidCount})` : ''}`}
      </button>
    </>}>
      <p className="hint mt-0">
        {t('အော့ဖ်လိုင်းမှာ ရောင်းထားသော order များကို ဤနေရာတွင် စောင့်ကြည့်နိုင်သည်။ ငွေရှင်းပြီး order များ ချိတ်ဆက်မှု ရချိန် အလိုအလျောက် sync ဖြစ်ပါမည်။')}
      </p>
      {!online && (
        <div className="offline-note">
          <Icon name="wifi" size={15} />
          {t('အော့ဖ်လိုင်း ဖြစ်နေသည် — ချိတ်ဆက်မှု ပြန်ရမှ sync လုပ်နိုင်မည်')}
        </div>
      )}
      {drafts.length === 0 ? <Empty text={t('အော့ဖ်လိုင်း အော်ဒါ မရှိပါ')} /> : (
        <div className="list sync-list">
          {drafts.map(d => (
            <div className={`list-row static sync-row ${d.status}`} key={d.key}>
              <span className="quick-ico sm">
                <Icon name={d.type === 'delivery' ? 'phone' : d.type === 'takeaway' ? 'cart' : 'table'} size={17} />
              </span>
              <div className="grow">
                <strong>#{d.order_no} · {money(d.total)}</strong>
                <small className="muted">
                  {d.items.length} {t(d.items.length === 1 ? 'ပစ္စည်း တစ်မျိုး' : 'မျိုး')}{d.opened_at ? ` · ${shopTime(d.opened_at)}` : ''}
                </small>
                {d.error && <div className="error-text">{d.error}</div>}
              </div>
              <span className={`badge ${d.status === 'paid' ? 'bad' : 'ok'}`}>
                {d.status === 'paid' ? t('sync စောင့်') : t('local အော်ဒါ')}
              </span>
              {d.status === 'open' && <button className="btn ghost sm" onClick={() => onOpen(d.key)}>{t('ဖွင့်')}</button>}
              {d.status === 'open' && <button className="btn danger sm" onClick={() => onRemove(d.key)}>{t('ဖျက်')}</button>}
            </div>
          ))}
        </div>
      )}
    </Modal>
  );
}

class ScreenErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { hasError: false };
  }
  static getDerivedStateFromError() {
    return { hasError: true };
  }
  componentDidUpdate(prevProps) {
    if (this.state.hasError && prevProps.resetKey !== this.props.resetKey) {
      this.setState({ hasError: false });
    }
  }
  render() {
    if (this.state.hasError) {
      return (
        <div className="panel" style={{ padding: '24px', textAlign: 'center', margin: '16px auto', maxWidth: 420 }}>
          <h3 style={{ marginTop: 0 }}>စာမျက်နှာ ဖွင့်ရာတွင် အမှားဖြစ်ပွားပါသည်</h3>
          <p className="hint">အင်တာနက် ပြတ်တောက်ခြင်း သို့မဟုတ် ဗားရှင်းအသစ် ပြောင်းလဲခြင်းကြောင့် ဖြစ်နိုင်ပါသည်။</p>
          <button className="btn" onClick={() => window.location.reload()}>စာမျက်နှာ ပြန်ဖွင့်မည်</button>
        </div>
      );
    }
    return this.props.children;
  }
}

function AppSkeleton() {
  return (
    <div className="skeleton-page" aria-busy="true" aria-label="Loading">
      <div className="sk-row"><span className="sk sk-title" /><span className="sk sk-pill" /></div>
      <div className="sk-cards">
        {[0, 1, 2, 3].map(i => (
          <div className="sk-card" key={i}>
            <span className="sk sk-line w40" />
            <span className="sk sk-line w70" />
            <span className="sk sk-line w55" />
          </div>
        ))}
      </div>
      <div className="sk-panel">
        <span className="sk sk-line w30" />
        {[0, 1, 2, 3, 4].map(i => (
          <div className="sk-list-row" key={i}>
            <span className="sk sk-dot" />
            <span className="sk sk-line w60" />
            <span className="sk sk-line w15" />
          </div>
        ))}
      </div>
    </div>
  );
}
