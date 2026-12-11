import { addWord, cleanWord, loadWords, MAX_WORDS, newWordId, removeWord, renameWord,
  setWordPicture, showWordPicture } from '../words.js';

export function mountParentWords(box) {
  box.innerHTML = `<div class="word-list"></div>
    <button class="pbtn" data-act="add-word" disabled>Add a word</button>
    <p class="voice-note" role="status" data-role="word-status"></p>`;
  const list = box.querySelector('.word-list'), add = box.querySelector('button');
  const status = box.querySelector('[role="status"]');
  const releases = new Set();
  const unsaved = new Set();
  let alive = true, pending = Promise.resolve(), serial = 0;   // serial: counts failed saves
  // Preserve the order of a blur, a file choice and Done even when storage takes a moment.
  function save(control, work) {
    pending = pending.then(async () => {
      try {
        await work();
        unsaved.delete(control);
      } catch {
        unsaved.add(control);
        serial++;
      }
      for (const c of unsaved) if (!box.contains(c)) unsaved.delete(c);
      status.textContent = unsaved.size ? "That change couldn't be saved on this iPad. Try again." : '';
    });
  }
  function count() {
    add.hidden = list.children.length >= MAX_WORDS;
  }
  function row(word) {
    // A new word's id is chosen once, so a retry after an add whose outcome was unknown can't add it twice.
    let id = word?.id, draftId = null, saved = word?.text || '', requested = saved, release;
    const el = document.createElement('div');
    el.className = 'word-row';
    el.innerHTML = `<input class="name-input" type="text" aria-label="Word to make" autocomplete="off"
        autocapitalize="none" autocorrect="off" spellcheck="false">
      <div class="word-actions">
        <button class="pbtn" data-act="picture">Add picture</button>
        <input type="file" accept="image/*" hidden>
        <button class="pbtn" data-act="clear-picture" hidden>Remove picture</button>
        <button class="pbtn" data-act="remove-word">Remove</button>
      </div>`;
    const field = el.querySelector('.name-input'), file = el.querySelector('[type="file"]');
    const picture = el.querySelector('[data-act="picture"]'), clear = el.querySelector('[data-act="clear-picture"]');
    field.value = saved;
    function paintPicture(pic) {
      if (release) { release(); releases.delete(release); release = null; }
      picture.style.backgroundImage = '';
      picture.classList.toggle('has-picture', !!pic);
      picture.textContent = pic ? 'Change picture' : 'Add picture';
      clear.hidden = !pic;
      if (pic && alive) {
        release = showWordPicture(picture, id, 'thumb');
        releases.add(release);
      }
    }
    paintPicture(word?.pic);
    const clean = () => {
      const raw = field.value, value = cleanWord(raw);
      if (raw !== value) {
        const pos = cleanWord(raw.slice(0, field.selectionStart)).length;
        field.value = value;
        field.setSelectionRange(pos, pos);
      }
    };
    field.oninput = (e) => { if (!e.isComposing) clean(); };
    field.oncompositionend = clean;
    function commit() {
      if ('removing' in el.dataset) return;
      clean();
      if (!field.value) { field.value = requested; return; }
      const text = field.value;
      if (text === requested) return;
      requested = text;
      el.dataset.saving = '';
      save(field, async () => {
        try {
          if (id) await renameWord(id, text);
          else id = await addWord(text, draftId ||= newWordId());
          el.dataset.word = id;
          saved = text;
        } catch (error) {
          if (requested === text) requested = saved;
          throw error;
        } finally {
          delete el.dataset.saving;
        }
      });
    }
    if (id) el.dataset.word = id;
    field.onchange = field.onblur = commit;
    field.onkeydown = (e) => { if (e.key === 'Enter' && !e.isComposing) field.blur(); };
    picture.onclick = () => {
      commit();
      if (requested) file.click();
      else field.focus();
    };
    function setPicture(value) {
      save(picture, async () => { await setWordPicture(id, value); paintPicture(!!value); });
    }
    file.onchange = () => {
      const picked = file.files[0];
      file.value = '';
      if (picked) setPicture(picked);
    };
    clear.onclick = () => setPicture(null);
    // A row being removed is frozen at once: nothing typed into it meanwhile can be saved after it.
    el.querySelector('[data-act="remove-word"]').onclick = () => {
      el.dataset.removing = '';
      el.inert = true;
      save(el, async () => {
        try {
          if (id) await removeWord(id);
        } catch (error) {
          delete el.dataset.removing;
          el.inert = false;
          throw error;
        }
        paintPicture(false);
        el.remove();
        count();
      });
    };
    list.append(el);
    count();
    return field;
  }

  add.onclick = () => {
    const draft = list.querySelector('.word-row:not([data-word]):not([data-saving]):not([data-removing]) input');
    (draft || row()).focus();
  };
  loadWords().then((words) => {
    if (!alive) return;
    if (!words) { status.textContent = "This iPad's word storage couldn't be read. Open the parent area to try again."; return; }
    words.forEach(row);
    add.disabled = false;
  });
  return {
    // Some touch keyboards leave the field focused when a button is tapped.
    // Done and Last one: commit the field being edited, wait for every save, and say whether all of
    // them are on the iPad. The editor is frozen meanwhile, so nothing is typed after the last save.
    async flush() {
      if (box.contains(document.activeElement)) document.activeElement.blur();
      box.inert = true;
      try {
        let work;
        do {
          work = pending;
          await work;
        } while (work !== pending);
      } finally {
        box.inert = false;
      }
      for (const c of unsaved) if (!box.contains(c)) unsaved.delete(c);
      if (unsaved.size) status.textContent = "That change couldn't be saved on this iPad. Try again, or tap Done again to leave without it.";
      // Which failures the parent is being told about: a later failure is told about afresh.
      return { saved: !unsaved.size, serial };
    },
    close() { alive = false; for (const release of releases) release(); },
  };
}
