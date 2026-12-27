import { playSequence, selectedVoice, silence, wordVoice } from '../audio.js';
import { getSettings, saveSettings } from '../settings.js';
import { mountParentPhotos } from './parent-photos.js';
import { mountParentWords } from './parent-words.js';
import { act } from '../lastone.js';
import { cleanName, MAX_NAME } from '../name.js';
import { FULL_AT, lastPencil } from '../trace/ink.js';

/** Parent area (behind the 3-second hold): offline status and settings. */
export function renderParent(root, { go, release, catalog, swStatus, onSwStatus, checkForUpdate }) {
  const el = document.createElement('section');
  el.className = 'screen parent';
  // Grouped into cards (a UI pass asked for on 2026-12-10): two columns on a landscape iPad, one in
  // portrait. Done stays at the top while the page scrolls. Each note sits under the setting it explains.
  el.innerHTML = `
    <header class="parent-top">
      <h1>For parents</h1>
      <button class="pbtn done" data-act="done">Done</button>
    </header>
    <div class="parent-body">
      <section class="pcard lastone-card">
        <button class="pbtn lastone" data-act="lastone">Last one</button>
        <div>
          <p class="voice-note"><strong>In the middle of something?</strong> You don't need to come here: hold that
            screen's Home button for 3 seconds. It turns into a moon and nothing else changes, so your child can
            finish. Show them the moon and say this is the last one.</p>
          <p class="voice-note"><strong>To let them choose one more thing,</strong> tap Last one here. Home comes
            back, and the Home button is a moon once they've chosen.</p>
          <p class="voice-note">When they finish a word, puzzle or trace with the moon up, it's the only button left.
            Anything else goes on until your child taps the moon. That shows a goodnight screen, which stays until you hold the
            corner again or the app is closed. Opening this screen turns Last one off.</p>
        </div>
      </section>
      <div class="pcols">
        <div class="pcol">
          <section class="pcard">
            <h2>Your child</h2>
            <h3>Name</h3>
            <input class="name-input" data-role="name" type="text" autocomplete="off" autocapitalize="words"
              autocorrect="off" spellcheck="false" aria-label="Your child's name">
            <p class="voice-note">Your child builds it in Words to make, spelled the way you type it (Sam or
              SAM); while it's the only word there, that Home tile shows it. Letters A–Z only, up to ${MAX_NAME}.
              It stays on this iPad.</p>
            <h3 id="p-lang">Say numbers and shapes in</h3>
            <div class="seg" data-setting="lang" role="group" aria-labelledby="p-lang">
              <button data-value="en">English</button><button data-value="zh">中文</button><button data-value="both">Both</button>
            </div>
          </section>
          <section class="pcard">
            <h2>Words to make</h2>
            <p class="voice-note">Add up to 11 words. Each can have 10 letters, A–Z or a–z.</p>
            <div data-role="words"></div>
            <h3 id="p-place">Letters to place</h3>
            <div class="seg" data-setting="place" role="group" aria-labelledby="p-place">
              <button data-value="all">All</button><button data-value="first">First letter</button>
            </div>
            <p class="voice-note">Your child's name is offered too. First letter fills in the rest.
              A word uses just its first letter if all its loose letters need more room.</p>
            <h3 id="p-guide">The word</h3>
            <div class="seg" data-setting="guide" role="group" aria-labelledby="p-guide">
              <button data-value="faint">Faint in place</button><button data-value="above">Shown above</button><button data-value="hidden">Not shown</button>
            </div>
            <p class="voice-note">Shown above: your child copies the word, a good next step after faint
              letters. Not shown: the picture and the speaker are the clue. A word with neither keeps its
              faint letters.</p>
            <h3 id="p-spare">Spare letters</h3>
            <div class="seg" data-setting="spare" data-number role="group" aria-labelledby="p-spare">
              <button data-value="0">None</button><button data-value="1">One</button><button data-value="2">Two</button>
            </div>
            <p class="voice-note">Extra loose letters that aren't in the word. Try one with the faint letters
              first. A long name gets fewer, as 12 loose letters is the most. A word of 12 letters (or 11 with
              spares) has no speaker, though the finished word is still said.</p>
            <h3 id="p-find">Find the word</h3>
            <div class="seg" data-setting="find" data-number role="group" aria-labelledby="p-find">
              <button data-value="0">Off</button><button data-value="2">Two words</button><button data-value="3">Three words</button>
            </div>
            <p class="voice-note">With two or more different words (the name counts), the words page gets an
              ear button: the iPad's voice asks "Where's Mommy?" and your child taps that word. Start with
              two familiar words that look different. With 12 word tiles there's no room for the ear: remove
              one.</p>
            <h3 id="p-wordpics">Pictures on word tiles</h3>
            <div class="seg" data-setting="wordpics" role="group" aria-labelledby="p-wordpics">
              <button data-value="show">Show</button><button data-value="hide">Hide</button>
            </div>
            <p class="voice-note">Words and pictures stay on this iPad. A word's picture still shows
              while your child makes it.</p>
            <p class="voice-note" data-role="word-voice"></p>
          </section>
          <section class="pcard">
            <h2>Tracing</h2>
            <h3 id="p-ease">How exact</h3>
            <div class="seg" data-setting="ease" role="group" aria-labelledby="p-ease">
              <button data-value="easy">Easy (either direction, wide)</button><button data-value="normal">Normal</button>
            </div>
            <h3 id="p-press">Pencil line</h3>
            <div class="seg" data-setting="press" role="group" aria-labelledby="p-press">
              <button data-value="even">Even</button><button data-value="gentle">Gentle</button><button data-value="firm">Firm</button>
            </div>
            <p class="voice-note">With Gentle or Firm, a light Apple Pencil touch draws a thin line and a
              firmer press a bold one, like a crayon; Firm needs a harder press for the bold line. Even draws
              the same line at any press. Fingers always draw the even line. Unless you choose Bold line only
              below, a trace counts however lightly your child presses.<span data-role="press"></span></p>
            <h3 id="p-gate">Trace counts</h3>
            <div class="seg" data-setting="gate" role="group" aria-labelledby="p-gate">
              <button data-value="any">At any press</button><button data-value="bold">Bold line only</button>
            </div>
            <p class="voice-note">With Bold line only, the Pencil's line still always appears, but the trace
              fills in only where the line is bold, pressed as hard as Gentle or Firm asks (with Even, as
              Gentle). A lighter press draws a thin line that doesn't count; pressing harder carries on
              from there, and a short light patch is forgiven. Fingers count as usual.</p>
          </section>
          <section class="pcard">
            <h2>Number play</h2>
            <h3 id="p-bowl">Bear asks for up to</h3>
            <div class="seg" data-setting="bowl" data-number role="group" aria-labelledby="p-bowl">
              <button data-value="3">3</button><button data-value="5">5</button><button data-value="10">10</button>
            </div>
            <h3 id="p-berries">As strawberries go in the bowl</h3>
            <div class="seg" data-setting="berries" role="group" aria-labelledby="p-berries">
              <button data-value="count">Count aloud</button><button data-value="quiet">Quiet</button>
            </div>
            <h3 id="p-bowlnext">A new request</h3>
            <div class="seg" data-setting="bowlnext" role="group" aria-labelledby="p-bowlnext">
              <button data-value="any">Any time</button><button data-value="match">After a match</button>
            </div>
            <p class="voice-note">In Bear's bowl, tap a strawberry to put it in the bowl (or back). With Count
              aloud, each move says how many are in the bowl (nothing once it's empty); with Quiet, moving
              strawberries makes no sound. Tap Bear to give him the bowl: he counts the strawberries aloud and
              says how many he has. When it's what he asked for, the bowl turns green; if not, he asks again.
              Only Bear checks. With Any time, › starts a new request without checking; with After a match, ›
              stays faded until Bear has counted the right number, and moving any strawberry fades it again
              until he counts a match (Home and Back still leave, and coming back brings a new request). In Which has more?, tapping the row
              with more says so ("Four is more.") and turns it green; the other row says its number.</p>
            <h3 id="p-buses">Buses at Bus stop</h3>
            <div class="seg" data-setting="buses" role="group" aria-labelledby="p-buses">
              <button data-value="button">Bus button</button><button data-value="own">Come by themselves</button>
            </div>
            <p class="voice-note">In Bus stop, your child listens for which bus to wait for, at three stops modelled on
              real Taipei ones, with their real routes. Nothing on screen shows which one; the ear says it
              again. With Bus button, a bus waits by the stop; the bus button
              sends it on and the next drives up, and the button stays faded until it stops. With Come by
              themselves, buses start coming once the question has been said, each crossing in about 2 s, and
              your child waves in time; a missed bus comes again a bus or two later. Tapping the bus there
              says its number; the hand waves to the driver (in Taipei you wave to stop a bus). The right bus stops and
              opens its door; waving at another just says its number. When your child catches the right bus, a
              card reader appears: one tap puts the card on it, with a soft beep, as you tap your card getting on
              (it doesn't hold up ›). The board lists every route the game has at the stop and when its next bus
              comes (sometimes a route isn't running); as each bus comes, its 即將進站
              scrolls in behind a little bus and blinks, as real boards do. › stays faded until the bus is
              caught, then starts a new round at the next stop. Buses coming by themselves go still 45 s
              after the last tap.</p>
          </section>
          <section class="pcard" data-role="voices" hidden>
            <h2>Voices</h2>
          </section>
        </div>
        <div class="pcol">
          <section class="pcard">
            <h2>中文 matching</h2>
            <p class="voice-note">The mountain button on the 中文 pages opens three games, easiest first: hear a
              word and find its picture; find the picture for a character; hear a word and find the character
              (its picture appears once it's found). Any choice says its name; the right one turns green. 木 日 月
              口 also say the word a toddler uses (樹, 太陽, 月亮, 嘴巴), and the picture game asks for them by it.
              In the middle game the character at the top is the clue and never speaks (a picture says its
              name when tapped): show your child the first round.</p>
            <h3 id="p-match">Choices</h3>
            <div class="seg" data-setting="match" data-number role="group" aria-labelledby="p-match">
              <button data-value="2">Two</button><button data-value="3">Three</button>
            </div>
            <p class="voice-note">Start with two. With two, a guess is right half the time.</p>
            <h3 id="p-matchink">Character in the middle game's pictures</h3>
            <div class="seg" data-setting="matchink" role="group" aria-labelledby="p-matchink">
              <button data-value="shown">Shown</button><button data-value="faint">Faint</button><button data-value="hidden">Hidden</button>
            </div>
            <p class="voice-note">For finding the picture for a character. Shown: each picture has its character
              drawn in, so it can be solved by matching shapes. Faint, then Hidden, take that help away; the right
              picture's character darkens in once it's found. The pictures still follow the characters' shapes
              (the sticks of 一 二 三), so Hidden is a harder game, not proof of meaning. The hear-it picture game
              always shows the characters.</p>
          </section>
          <section class="pcard">
            <h2>Puzzles</h2>
            <div data-role="photos"></div>
            <p class="voice-note">Photos stay on this iPad, in this app's own storage, and are never uploaded.
              Add them in the Home Screen app: a Safari tab keeps a separate copy. Deleting the app deletes
              them; the originals stay in Photos.</p>
            <h3 id="p-pieces">Pieces</h3>
            <div class="seg" data-setting="pieces" data-number role="group" aria-labelledby="p-pieces">
              <button data-value="4">4</button><button data-value="6">6</button><button data-value="9">9</button><button data-value="12">12</button><button data-value="16">16</button><button data-value="20">20</button><button data-value="24">24</button>
            </div>
            <p class="voice-note">Every piece is out from the start; with many pieces they overlap a little
              around the frame.</p>
            <h3 id="p-edges">Piece edges</h3>
            <div class="seg" data-setting="edges" role="group" aria-labelledby="p-edges">
              <button data-value="classic">Classic</button><button data-value="wavy">Wavy</button>
            </div>
            <h3 id="p-join">How pieces fit</h3>
            <div class="seg" data-setting="join" role="group" aria-labelledby="p-join">
              <button data-value="frame">Into the frame</button><button data-value="free">To each other</button>
            </div>
            <p class="voice-note">"To each other" has no frame: pieces join when one is put next to where it
              belongs, and then move together.</p>
            <h3 id="p-turn">Turned pieces</h3>
            <div class="seg" data-setting="turn" role="group" aria-labelledby="p-turn">
              <button data-value="off">Off</button><button data-value="on">On</button>
            </div>
            <p class="voice-note">Tap a piece or group to turn it a quarter turn. Pieces fit the frame upright.
              In "To each other", matching edges join when the pieces face the same way. Turn the whole photo
              upright to finish.</p>
            <h3 id="p-under">Picture in the frame</h3>
            <div class="seg" data-setting="under" role="group" aria-labelledby="p-under">
              <button data-value="faint">Faint</button><button data-value="off">Off</button>
            </div>
            <h3 id="p-lines">Piece shapes in the frame</h3>
            <div class="seg" data-setting="lines" role="group" aria-labelledby="p-lines">
              <button data-value="show">Show</button><button data-value="hide">Hide</button>
            </div>
            <p class="voice-note">With the picture off and the shapes hidden, the frame is empty.</p>
            <h3 id="p-click">Click when a piece fits</h3>
            <div class="seg" data-setting="click" role="group" aria-labelledby="p-click">
              <button data-value="on">On</button><button data-value="off">Off</button>
            </div>
          </section>
          <section class="pcard">
            <h2>This copy of the app</h2>
            <p class="status" data-role="status"></p>
            <button class="pbtn" data-act="update">Check for an update</button>
            <p class="note">Keep your child in the app with Guided Access (Settings → Accessibility → Guided
              Access), which can also end the session after a set time.${release?.recorder
                ? ' Recordings are made at <b>/record</b> on this app\'s address, from a phone or a computer.' : ''}</p>
          </section>
        </div>
      </div>
    </div>`;

  const voicesCard = el.querySelector('[data-role="voices"]');
  for (const [lang, title] of [['en', 'English voice'], ['zh', '中文 voice']]) {
    const packs = Object.entries(release?.voices?.packs ?? {}).filter(([, pack]) => pack.lang === lang)
      .sort(([, a], [, b]) => (b.default - a.default) || a.label.localeCompare(b.label));   // default first
    if (packs.length < 2) continue;
    const heading = document.createElement('h3');
    heading.textContent = title;
    const row = document.createElement('div');
    row.className = 'seg';
    row.setAttribute('role', 'group');
    row.setAttribute('aria-label', title);
    for (const [id, pack] of packs) {
      const button = document.createElement('button');
      button.textContent = pack.label;
      button.setAttribute('aria-pressed', String(id === selectedVoice(lang)));
      button.addEventListener('click', () => {
        saveSettings({ voices: { ...getSettings().voices, [lang]: id } });
        for (const b of row.children) b.setAttribute('aria-pressed', String(b === button));
        // The sample is "one" (or the next number the voice has), the same word for every voice.
        const sample = Array.from({ length: 10 }, (_, i) => `${id}/num.${i + 1}.${lang}`).find((key) => release.clips[key])
          ?? Object.keys(release.clips).find((key) => key.startsWith(id + '/'));
        if (sample) playSequence([sample]);
      });
      row.append(button);
    }
    // A voice without some words (YunJhe) plays those in the default voice: say which. The number
    // work (11–40 and Number play, which Guy and Andrew lack) is named as one thing.
    const [defaultId, defaultPack] = packs[0];
    const numberWork = (clip) => /^(teen|bowl|pond|ducks|more|bus)\./.test(clip) || /^(num|count)\.(1[1-9]|[23][0-9]|40)\./.test(clip);
    const gaps = packs.slice(1).map(([id, pack]) => {
      const missing = Object.keys(release.clips).filter((key) => key.startsWith(defaultId + '/'))
        .map((key) => key.slice(defaultId.length + 1)).filter((clip) => !release.clips[`${id}/${clip}`]);
      const parts = [];
      const words = missing.filter((clip) => !numberWork(clip)).map((clip) => catalog?.clips?.[clip]?.text).filter(Boolean);
      if (words.length) parts.push(words.join(' '));
      if (missing.some(numberWork)) parts.push('the numbers 11–40 and Number play');
      return parts.length ? `With ${pack.label.split(' (')[0]}, ${parts.join(', ')} are in ${defaultPack.label.split(' (')[0]}'s voice.` : '';
    }).filter(Boolean);
    voicesCard.append(heading, row);
    voicesCard.hidden = false;
    if (gaps.length) {
      const note = document.createElement('p');
      note.className = 'voice-note';
      note.textContent = gaps.join(' ');
      voicesCard.append(note);
    }
  }

  if (release?.voices?.disclosure) {
    const disclosure = document.createElement('p');
    disclosure.className = 'note';
    disclosure.textContent = release.voices.disclosure;
    voicesCard.append(disclosure);
    voicesCard.hidden = false;
  }

  const statusEl = el.querySelector('[data-role="status"]');
  const showStatus = (s) => {
    const id = s.release ? s.release.slice(0, 6) : 'unknown';
    let text;
    if (!s.supported) text = 'This browser cannot keep the app offline.';
    else if (!s.standalone) text = `Release ${id}. This is a Safari tab, which keeps its own copy. Use Share → Add to Home Screen, then open the new icon once while online and check for ✓ there.`;
    else if (s.waiting) text = `Release ${id}. An update has downloaded and switches over the next time the app is on its home screen.`;
    else if (s.installing) text = `Release ${id}. Downloading for offline use… stay online with the app open.`;
    else if (s.switching) text = `Release ${id}. Saved for offline use; it finishes switching the next time the app is on its home screen.`;
    else if (s.controlled) text = `Release ${id}. Ready offline ✓ (no connection needed).`;
    else text = `Release ${id}. Not yet saved for offline use: stay online, then reopen the app.`;
    // Offline, a failed check is expected (the app is meant to work offline): say so plainly.
    if (s.lastCheck === 'failed') text = s.online ? `The update check failed. ${text}` : `No connection, so no update check. ${text}`;
    if (s.lastCheck === 'checking') text = `Checking for an update… ${text}`;
    statusEl.textContent = text;
  };
  showStatus(swStatus());
  const off = onSwStatus(showStatus);

  const settings = getSettings();
  for (const seg of el.querySelectorAll('[data-setting]')) {
    const key = seg.dataset.setting;
    const paint = (v) => seg.querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.value === String(v))));
    paint(settings[key]);
    seg.addEventListener('click', (e) => {
      const b = e.target.closest('button');
      if (!b) return;
      // A number setting is kept as a number, not the button's string.
      saveSettings({ [key]: seg.hasAttribute('data-number') ? Number(b.dataset.value) : b.dataset.value });
      paint(b.dataset.value);
    });
  }
  // How hard the last Pencil trace pressed (ink.js: in memory only), to help choose Gentle or Firm.
  const pressed = lastPencil();
  const n = (v) => v.toFixed(2);
  if (pressed?.none) {
    el.querySelector('[data-role="press"]').textContent = ' The last Pencil trace gave no pressure readings,'
      + ' so its line can\'t follow the press: Gentle and Firm draw the even line, and with Bold line only it'
      + ' draws a thin line that never counts.';
  } else if (pressed?.steady) {
    el.querySelector('[data-role="press"]').textContent = ` The last Pencil trace read ${n(pressed.typical)} the`
      + ' whole time, so this Pencil probably doesn\'t measure pressure: its line won\'t change with Gentle or Firm,'
      + ' and Bold line only can\'t tell a light press from a firm one.';
  } else if (pressed) {
    el.querySelector('[data-role="press"]').textContent = ` The last Pencil trace pressed about ${n(pressed.typical)}`
      + ` (firmest ${n(pressed.firmest)}), where 1 is the hardest the iPad measures. Gentle gives the bold line`
      + ` from ${n(FULL_AT.gentle)}, Firm from ${n(FULL_AT.firm)}.`;
  }
  // His name: only A–Z, kept as typed, saved as it's typed.
  const nameInput = el.querySelector('[data-role="name"]');
  nameInput.value = cleanName(settings.name);
  const typed = (e) => {
    if (e.isComposing) return;              // a keyboard still composing: wait for it to finish
    const raw = nameInput.value;
    const v = cleanName(raw);
    if (v !== raw) {                          // keep the caret where it was, less what was dropped
      const at = cleanName(raw.slice(0, nameInput.selectionStart ?? raw.length)).length;
      nameInput.value = v;
      nameInput.setSelectionRange(at, at);
    }
    saveSettings({ name: v });
  };
  nameInput.addEventListener('input', typed);
  nameInput.addEventListener('compositionend', typed);
  el.querySelector('[data-act="update"]').addEventListener('click', () => {
    Promise.resolve(checkForUpdate()).finally(() => showStatus(swStatus()));
  });
  const done = el.querySelector('[data-act="done"]');
  const words = mountParentWords(el.querySelector('[data-role="words"]'));
  // Which voice says a finished word (audio.js sayWord). The list can fill in late, or change while the
  // parent is in Settings downloading a voice.
  const wordVoiceNote = el.querySelector('[data-role="word-voice"]');
  function noteWordVoice() {
    const v = wordVoice();
    wordVoiceNote.textContent = v
      ? `A finished word, and a tap on the speaker beside Start over, is said in this iPad's own voice: ${v.name}, `
        + 'the best English voice this browser offers. For a clearer one, download an Enhanced or Premium '
        + 'English voice in Settings › Accessibility › Spoken Content › Voices.'
      : "This browser offers no English voice on the device, so finished words aren't said.";
  }
  noteWordVoice();
  const onVisible = () => { if (!document.hidden) noteWordVoice(); };
  window.speechSynthesis?.addEventListener?.('voiceschanged', noteWordVoice);
  document.addEventListener('visibilitychange', onVisible);
  // Last one (lastone.js): set it and go straight back to Home, where the child picks.
  const lastBtn = el.querySelector('[data-act="lastone"]');
  // A word change that couldn't be saved stops the next Done (or Last one), which says so; the one after
  // leaves without it, unless another change has failed meanwhile.
  let leaving = false, warned = -1;     // the failed saves (words.flush's serial) already told about
  async function leave(arm) {
    if (leaving || done.disabled) return;
    leaving = true;
    const { saved, serial } = await words.flush();
    leaving = false;
    if (!el.isConnected || done.disabled) return;
    if (!saved && warned !== serial) { warned = serial; return; }
    if (arm) act('arm');
    go('#/');
  }
  done.addEventListener('click', () => leave(false));
  lastBtn.addEventListener('click', () => leave(true));
  // While photos are being added or removed, both ways out wait: leaving would stop it part-way.
  const unPhotos = mountParentPhotos(el.querySelector('[data-role="photos"]'), {
    busy: (on) => { done.disabled = on; lastBtn.disabled = on; },
  });
  root.append(el);
  return () => {
    off(); unPhotos(); words.close(); silence();
    window.speechSynthesis?.removeEventListener?.('voiceschanged', noteWordVoice);
    document.removeEventListener('visibilitychange', onVisible);
  };
}
