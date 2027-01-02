import { useEffect, useRef } from "react";

// On a phone, Back (or the back swipe) closes the sheet or site plan over the map instead of
// leaving the map. Each one that opens adds a step to the browser's history; Back takes that
// step off and closes the one on top. Closing it any other way takes the step off too.
//
// Analytics and Next never hear about these steps, so opening a pin isn't a page view:
// GA_SCRIPT in layout.tsx listens for Back before they load, and calls onPop from there.
type Layer = { close: () => void };
const open: Layer[] = [];
let ours = 0;     // steps we're taking off ourselves: nothing to close for those
let address = ""; // the newest address (?site, ?v, ?new); going back would bring up an older one

export function keepAddress(href: string) { address = href; }

// True when the step was one of ours.
function onPop(): boolean {
  let top: Layer | undefined;
  if (ours > 0) ours--;
  else if (!(top = open.pop())) return false;
  if (address && address !== window.location.href) {
    const replace = (window as any).__quietReplace || window.history.replaceState.bind(window.history);
    replace(window.history.state, "", address);
  }
  top?.close();
  return true;
}

// Render this while the sheet or plan is open. `skip` is read once, when it opens.
export function BackCloses({ onClose, skip }: { onClose: () => void; skip?: () => boolean }) {
  const latest = useRef(onClose);
  useEffect(() => { latest.current = onClose; });
  useEffect(() => {
    if (skip?.()) return;
    const me: Layer = { close: () => latest.current() };
    (window as any).__closeTop = onPop;
    open.push(me);
    address = window.location.href;
    const push = (window as any).__quietPush || window.history.pushState.bind(window.history);
    push({ ...window.history.state, overMap: open.length }, "");
    return () => {
      const i = open.indexOf(me);
      if (i === -1) return; // Back closed it: its step is already gone
      open.splice(i, 1);
      if (window.history.state?.overMap) { ours++; window.history.back(); }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return null;
}
