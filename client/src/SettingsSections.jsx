import React, { useEffect, useRef, useState } from 'react';
import { useLang } from './i18n.js';

// The second list in Settings: for a tab with lots of sections (Profile, Security, Appearance) it slides out to the right of the main tab list and lists the
// sections of the page on screen. Click one to scroll to it; the one you are reading is marked as you scroll.
//
// Nothing has to be registered per tab. It reads the section headings out of the page itself (the selectors below), so a new section shows up on its own,
// and so does a translated or renamed one. To get a section into the list, make its heading one of those. To change when a tab gets the list, change MIN_SECTIONS.
const MIN_SECTIONS = 4;
const SELECTOR = [
  '.sec-section > h2', // Security: <section class="sec-section"><h2>
  '.ed-sec > .ed-head > h2', // Profile: <section class="ed-sec"><div class="ed-head"><h2>
  '.appearance > label', // Appearance and Notifications use a small label above each group
  '.notify-settings > label',
].join(', ');
const FROM_TOP = 24; // px of room left above a section after jumping to it
const SPY_AT = 120; // a section counts as the one being read once its top has scrolled this far up

// "GRADIENT" -> "Gradient": a few labels are written in capitals for the old look. Anything else is left as written.
const tidy = (s) => {
  const t = s.replace(/\s+/g, ' ').trim();
  return t.length > 1 && t === t.toUpperCase() && /[A-Z]/.test(t) ? t[0] + t.slice(1).toLowerCase() : t;
};
// Only the heading's own words: a "Beta" tag or an icon inside it is not part of the name.
const ownText = (el) => {
  const own = Array.from(el.childNodes).filter((n) => n.nodeType === 3).map((n) => n.textContent).join('');
  return tidy(own.trim() ? own : el.textContent || '');
};

// The sections on screen right now, in page order: [{ el: the heading, target: what to scroll to, label }].
// A tab that is mounted but hidden (the profile editor stays mounted while another tab is open) has no layout boxes, so it is skipped.
export function findSections(root) {
  if (!root) return [];
  const out = [];
  root.querySelectorAll(SELECTOR).forEach((el) => {
    if (el.matches('.check-row, .custom-row') || !el.getClientRects().length) return;
    const label = ownText(el);
    if (label) out.push({ el, target: el.closest('section') || el, label });
  });
  return out;
}
const sameList = (a, b) => a.length === b.length && a.every((x, i) => x.el === b[i].el && x.label === b[i].label);

export function SettingsSections({ tab, contentRef, mainRef }) {
  const { t } = useLang();
  const [items, setItems] = useState([]);
  const [active, setActive] = useState(0);
  const lockUntil = useRef(0); // while a click's smooth scroll is running, the scroll position does not move the highlight
  const open = items.length >= MIN_SECTIONS;

  // While the panel slides away (the new tab has too few sections) it keeps showing the last list instead of emptying out as it goes.
  const kept = useRef({ items: [], tab });
  if (open) kept.current = { items, tab };
  const list = kept.current.items;

  // Find the sections now, and again whenever the page changes: another tab, content that loads late, a section that appears or goes.
  useEffect(() => {
    const root = contentRef.current;
    if (!root) return undefined;
    let raf = 0;
    const scan = () => { raf = 0; const next = findSections(root); setItems((prev) => (sameList(prev, next) ? prev : next)); };
    const queue = () => { if (!raf) raf = requestAnimationFrame(scan); };
    scan();
    const mo = new MutationObserver(queue);
    mo.observe(root, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ['style', 'class'] });
    return () => { mo.disconnect(); if (raf) cancelAnimationFrame(raf); };
  }, [tab, contentRef]);

  // Mark the section being read.
  useEffect(() => {
    const main = mainRef.current;
    if (!main || !open) return undefined;
    let raf = 0;
    const spy = () => {
      raf = 0;
      if (Date.now() < lockUntil.current) return;
      const top = main.getBoundingClientRect().top;
      let at = 0;
      items.forEach((s, i) => { if (s.target.getBoundingClientRect().top - top <= SPY_AT) at = i; });
      // Sections near the end of a page can never reach the top: at the very bottom the last one is the one being read.
      if (main.scrollHeight > main.clientHeight + 8 && main.scrollTop + main.clientHeight >= main.scrollHeight - 4) at = items.length - 1;
      setActive(at);
    };
    const queue = () => { if (!raf) raf = requestAnimationFrame(spy); };
    spy();
    main.addEventListener('scroll', queue, { passive: true });
    window.addEventListener('resize', queue);
    return () => { main.removeEventListener('scroll', queue); window.removeEventListener('resize', queue); if (raf) cancelAnimationFrame(raf); };
  }, [items, open, mainRef]);

  const go = (i) => {
    const main = mainRef.current;
    const s = list[i];
    if (!main || !s) return;
    let target = s.target;
    if (!target.isConnected) { // the page was redrawn since the list was made: find the same section again
      const fresh = findSections(contentRef.current).find((x) => x.label === s.label);
      if (fresh) target = fresh.target;
    }
    lockUntil.current = Date.now() + 700;
    setActive(i);
    const delta = target.getBoundingClientRect().top - main.getBoundingClientRect().top - FROM_TOP;
    const calm = typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    main.scrollTo({ top: main.scrollTop + delta, behavior: calm ? 'auto' : 'smooth' });
  };

  const on = Math.min(active, list.length - 1);
  return (
    <aside className={'settings-sub' + (open ? ' open' : '')} aria-hidden={!open}>
      <nav className="settings-sub-in" aria-label={t('On this page')}>
        <p className="settings-sub-title">{t('On this page')}</p>
        {/* keyed by tab so the list fades in when you move between two tabs that both have one */}
        <div className="settings-sub-list" key={kept.current.tab}>
          {list.map((s, i) => (
            <button type="button" key={i + s.label} tabIndex={open ? 0 : -1} className={'ss-item' + (i === on ? ' on' : '')} aria-current={i === on ? 'true' : undefined} onClick={() => go(i)}>{s.label}</button>
          ))}
        </div>
      </nav>
    </aside>
  );
}
