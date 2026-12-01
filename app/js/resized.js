// Calls fn after el's laid-out size changes, and returns a function that stops watching.
// Turning the iPad can fire the window's resize event before the page has its new size, with no
// event once it settles: on 2026-11-30 a puzzle turned back to landscape was dealt for the landscape
// width and the portrait height, so pieces were dealt below the bottom of the screen. Watching the element itself
// catches the settled size whenever it arrives.
export function whenResized(el, fn) {
  const size = () => {
    const r = el.getBoundingClientRect();
    return [r.width, r.height];
  };
  let last = size();
  const observer = new ResizeObserver(() => {
    const now = size();
    if (now[0] === last[0] && now[1] === last[1]) return;
    last = now;
    fn();
  });
  observer.observe(el);
  return () => observer.disconnect();
}
