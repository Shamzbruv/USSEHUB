/* Keeps the floating WhatsApp shortcut out of the way: hidden while the page is
   scrolling or a field is in use, then shown only where it covers no text,
   control or media. With no clear spot it stays hidden. */
(() => {
  'use strict';
  const fab = document.querySelector('.floating-whatsapp');
  if (!fab) return;

  const SETTLE = 450;   // quiet time after the last scroll before it returns
  const GAP = 8;        // clear space kept around the shortcut
  const CONTROLS = 'a[href],button,input,select,textarea,summary,label,iframe,video,canvas,img,[role="button"],[onclick],[tabindex]:not([tabindex="-1"])';
  const FIELDS = 'input,select,textarea,[contenteditable="true"]';
  let timer = 0;
  let quietUntil = 0;

  const hide = () => { delete fab.dataset.wa; };
  const visible = el => el.checkVisibility
    ? el.checkVisibility({opacityProperty: true, visibilityProperty: true, checkOpacity: true, checkVisibilityCSS: true})
    : getComputedStyle(el).visibility !== 'hidden';

  // Boxes of everything readable or clickable that is currently on screen.
  const obstacles = (width, height) => {
    const boxes = [];
    const onScreen = r => r.width > 0 && r.height > 0 && r.bottom > 0 && r.top < height && r.right > 0 && r.left < width;
    for (const el of document.body.querySelectorAll(CONTROLS)) {
      if (fab.contains(el)) continue;
      const box = el.getBoundingClientRect();
      if (onScreen(box) && visible(el)) boxes.push(box);
    }
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    const range = document.createRange();
    while (walker.nextNode()) {
      const node = walker.currentNode;
      if (!node.data.trim() || fab.contains(node)) continue;
      range.selectNodeContents(node);
      if (!onScreen(range.getBoundingClientRect()) || !visible(node.parentElement)) continue;
      for (const box of range.getClientRects()) if (onScreen(box)) boxes.push(box);
    }
    return boxes;
  };

  // An open dialog or drawer sits above the page; the shortcut must not join it.
  const underOverlay = (x, y) => {
    for (let el = document.elementsFromPoint(x, y).find(hit => !fab.contains(hit)); el && el !== document.body; el = el.parentElement) {
      if (getComputedStyle(el).position === 'fixed') return true;
    }
    return false;
  };

  const place = () => {
    timer = 0;
    const wait = quietUntil - performance.now();
    if (wait > 0) { schedule(wait); return; }
    if (document.activeElement?.matches(FIELDS)) { hide(); return; }

    const width = document.documentElement.clientWidth;
    const height = window.innerHeight;
    const edge = width <= 760 ? 12 : 18;
    const boxes = obstacles(width, height);
    const previous = fab.dataset.waSize;
    const size = {};
    for (const kind of ['pill', 'icon']) {
      fab.dataset.waSize = kind;
      size[kind] = {w: fab.offsetWidth, h: fab.offsetHeight};
    }
    const fits = (kind, right, bottom) => {
      const {w, h} = size[kind];
      const box = {left: width - right - w, right: width - right, top: height - bottom - h, bottom: height - bottom};
      return box.left >= 0
        && !boxes.some(b => b.left < box.right + GAP && b.right > box.left - GAP && b.top < box.bottom + GAP && b.bottom > box.top - GAP)
        && !underOverlay((box.left + box.right) / 2, (box.top + box.bottom) / 2);
    };
    // Preferred corner first, then a compact icon, stepping up the right edge,
    // and finally the opposite corner.
    const spots = [['pill', edge, edge], ['icon', edge, edge]];
    for (let up = 24; up <= height * .4; up += 24) spots.push(['icon', edge, edge + up]);
    spots.push(['icon', width - edge - size.icon.w, edge]);
    const spot = spots.find(s => fits(...s));
    if (!spot) { if (previous) fab.dataset.waSize = previous; hide(); return; }
    fab.dataset.waSize = spot[0];
    fab.style.setProperty('--wa-right', `${spot[1]}px`);
    fab.style.setProperty('--wa-bottom', `${spot[2]}px`);
    fab.dataset.wa = 'shown';
  };
  const schedule = delay => { if (!timer) timer = setTimeout(place, delay); };
  const moving = () => {
    quietUntil = performance.now() + SETTLE;
    hide();
    schedule(SETTLE);
  };

  window.addEventListener('scroll', moving, {passive: true});
  window.addEventListener('resize', moving, {passive: true});
  // Scrolling inside a panel moves content without moving the page.
  document.addEventListener('scroll', event => { if (event.target !== document) schedule(200); }, {passive: true, capture: true});
  document.addEventListener('focusin', event => { if (event.target.matches?.(FIELDS)) hide(); });
  document.addEventListener('focusout', () => schedule(SETTLE));
  document.addEventListener('transitionend', event => { if (event.target !== fab) schedule(200); });
  // Listings, menus and dialogs change the page after it has loaded.
  new MutationObserver(records => {
    if (records.some(record => !fab.contains(record.target))) schedule(200);
  }).observe(document.body, {subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ['class', 'style', 'hidden', 'open']});
  new ResizeObserver(() => schedule(200)).observe(document.body);
  window.addEventListener('load', () => schedule(200));
  schedule(SETTLE);
})();
