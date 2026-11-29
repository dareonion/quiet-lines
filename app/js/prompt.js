// A navigation tap can request one question. Every route consumes the request,
// including history visits and redirects to other screens.
let destination;

export function armPrompt(hash) { destination = hash; }

export function takePrompt(hash) {
  const requested = hash === destination;
  destination = undefined;
  return requested;
}
