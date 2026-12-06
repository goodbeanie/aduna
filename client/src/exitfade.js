// Fades Settings and dialogs out when they close.
//
// React removes a dialog from the page the moment the app stops rendering it, and there are dozens of places that do that (the X, Escape,
// a click on the backdrop, Save, Done, "setModal(null)" after a request...). Rather than touch each one, this watches for a Settings screen
// or a dialog overlay being removed, puts the very same element back as a see-through, untouchable copy ("ghost"), fades it out with the
// .is-leaving rules in transitions.css, and then deletes it. The app never knows: the real dialog is already gone, so nothing can be clicked.
//
// Skipped when: the person asked for reduced motion; the removed screen is replaced by another of the same kind in the same moment (a dialog
// that turns into the next step, which would otherwise show two dim backdrops); the whole app is torn down (log out), as only the screen itself counts.
// Remove the import in main.jsx to undo.

const SEL = '.settings-screen, .overlay:not(.celebrate)';
const kindOf = (el) => (el.classList.contains('settings-screen') ? 's' : 'o');
const scrolls = new WeakMap(); // a removed element forgets how far it was scrolled, so the last position is kept here while it is on screen

function leave(node, rec) {
  const parent = rec.target && rec.target.isConnected ? rec.target : document.body;
  const next = rec.nextSibling && rec.nextSibling.parentNode === parent ? rec.nextSibling : null;
  node.classList.add('is-leaving');
  node.setAttribute('aria-hidden', 'true');
  node.inert = true;
  parent.insertBefore(node, next);
  for (const el of [node, ...node.querySelectorAll('*')]) {
    const s = scrolls.get(el);
    if (s) { el.scrollTop = s[0]; el.scrollLeft = s[1]; }
  }
  const done = () => node.remove();
  node.addEventListener('animationend', (e) => { if (e.target === node) done(); });
  setTimeout(done, 500); // if the animation never runs, the copy still goes away
}

export function initExitFade() {
  if (typeof MutationObserver === 'undefined' || typeof document === 'undefined') return;
  const reduce = window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : null;
  document.addEventListener('scroll', (e) => {
    const t = e.target;
    if (t instanceof Element && t.closest(SEL)) scrolls.set(t, [t.scrollTop, t.scrollLeft]);
  }, { capture: true, passive: true });
  new MutationObserver((records) => {
    if (reduce && reduce.matches) return;
    const added = new Set();
    const gone = [];
    for (const rec of records) {
      for (const n of rec.addedNodes) if (n.nodeType === 1 && n.matches(SEL) && !n.classList.contains('is-leaving')) added.add(kindOf(n));
      for (const n of rec.removedNodes) if (n.nodeType === 1 && n.matches(SEL) && !n.classList.contains('is-leaving')) gone.push([n, rec]);
    }
    for (const [n, rec] of gone) {
      if (n.isConnected || added.has(kindOf(n))) continue; // moved, or replaced by the next step
      leave(n, rec);
    }
  }).observe(document.body, { childList: true, subtree: true });
}
