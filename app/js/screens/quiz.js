import { icons } from '../icons.js';
import { showPicture } from '../art.js';
import { hasClip, playSequence, silence } from '../audio.js';
import { question, quizLetters } from '../quiz.js';

/**
 * Phonics quiz for one letter: "Which one starts with /b/?" and three pictures (quiz.js).
 * - The question is said only after a tap: the card's ear button and the ‹ › arrows arm it just
 *   before they navigate. Opening the address directly, reloading or going back in history is silent;
 *   the speaker button says it again. (Calm rule 3: sound only when the child does something.)
 * - Any picture says its own word. The right one also fills in softly and then says the sound
 *   ("ball… b"): a word then its sound, like counting's last tap, is the one sequence here.
 *   A picture that doesn't fit gets no mark and no other sound: there is no wrong.
 * - Nothing advances by itself. ‹ › go to the previous and next letters that have a question.
 */
let armed = false;
const visits = new Map();   // this session's visits per letter: the right picture takes turns

/** Call just before navigating to a quiz from a tap, so the question is said on arrival. */
export function armPrompt() { armed = true; }
export function disarmPrompt() { armed = false; }

export function renderQuiz(root, { item, catalog, go }) {
  const sayNow = armed;
  armed = false;
  const visit = visits.get(item.id) ?? 0;
  visits.set(item.id, visit + 1);
  const q = question(item, catalog, visit, hasClip);
  // No question to hear (a self-hosted copy without its recordings): the
  // letter's card instead, silently, rather than an empty screen.
  if (!q) { location.replace(`#/card/${item.id}`); return () => {}; }
  const letters = quizLetters(catalog, hasClip);
  const at = letters.indexOf(item);
  const prev = at > 0 ? letters[at - 1] : null;
  const next = at >= 0 && at < letters.length - 1 ? letters[at + 1] : null;

  const el = document.createElement('section');
  el.className = 'screen quiz';
  el.innerHTML = `
    <div class="bar">
      <div class="bar-group">
        <button class="round" data-act="home" aria-label="Home">${icons.home}</button>
        <button class="round" data-act="back" aria-label="Back to the letter">${icons.back}</button>
      </div>
      <button class="round" data-act="ask" aria-label="Say the question again">${icons.speaker}</button>
    </div>
    <div class="quiz-body">
      <button class="round arrow" data-act="prev" aria-label="Previous letter" ${prev ? '' : 'hidden'}>${icons.prev}</button>
      <div class="quiz-choices"></div>
      <button class="round arrow" data-act="next" aria-label="Next letter" ${next ? '' : 'hidden'}>${icons.next}</button>
    </div>`;
  const box = el.querySelector('.quiz-choices');
  let speaking = 0;
  const speak = async (btn, ids) => {
    const mine = ++speaking;
    el.querySelectorAll('.speaking').forEach((b) => b.classList.remove('speaking'));
    btn?.classList.add('speaking');
    await playSequence(ids);
    if (mine === speaking) btn?.classList.remove('speaking');
  };
  for (const w of q.choices) {
    const pic = document.createElement('button');
    pic.className = 'quiz-pic';
    showPicture(pic, w);
    pic.setAttribute('aria-label', w.word);
    if (w === q.target) pic.dataset.right = '';
    pic.addEventListener('click', () => {
      if (w === q.target) {
        pic.classList.add('found');
        speak(pic, [w.clip, q.sound]);
      } else {
        speak(pic, [w.clip]);
      }
    });
    box.append(pic);
  }
  el.querySelector('[data-act="ask"]').addEventListener('click', (e) => speak(e.currentTarget, [q.prompt]));
  const move = (to) => { armPrompt(); go(`#/quiz/${to.id}`); };
  el.querySelector('[data-act="home"]').addEventListener('click', () => go('#/'));
  el.querySelector('[data-act="back"]').addEventListener('click', () => go(`#/card/${item.id}`));
  el.querySelector('[data-act="prev"]').addEventListener('click', () => prev && move(prev));
  el.querySelector('[data-act="next"]').addEventListener('click', () => next && move(next));
  root.append(el);
  if (sayNow) speak(el.querySelector('[data-act="ask"]'), [q.prompt]);
  return () => silence();
}
