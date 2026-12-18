import { useEffect, useState } from 'react';

/* One breakpoint source for every toolbar row so JS and CSS agree:
   phone <= 720px · tablet 721-1024px · desktop 1025-1420px · wide >= 1421px.
   Desktop still has to share the row with the sidebar (~260px of chrome), so
   "everything labelled" only starts at 1421px (datapos.css tool-label rules). */

const QUERY = {
  phone: '(max-width: 720px)',
  tablet: '(max-width: 1024px)',
  wide: '(min-width: 1421px)',
};

function useMatches(query) {
  const [matches, setMatches] = useState(() =>
    typeof window !== 'undefined' ? window.matchMedia(query).matches : false
  );
  useEffect(() => {
    const mql = window.matchMedia(query);
    const onChange = (e) => setMatches(e.matches);
    setMatches(mql.matches);
    mql.addEventListener('change', onChange);
    return () => mql.removeEventListener('change', onChange);
  }, [query]);
  return matches;
}

export function useToolbarBreakpoint() {
  const phone = useMatches(QUERY.phone);
  const tablet = useMatches(QUERY.tablet);
  const wide = useMatches(QUERY.wide);
  if (phone) return 'phone';
  if (tablet) return 'tablet';
  return wide ? 'wide' : 'desktop';
}

export const useIsPhone = () => useMatches(QUERY.phone);
export const useIsTablet = () => useMatches(QUERY.tablet);
export const useIsWide = () => useMatches(QUERY.wide);
