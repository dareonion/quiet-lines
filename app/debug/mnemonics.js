import { MNEMONIC_CHARS, mnemonicSVG } from '../js/mnemonics.js';

const status = document.querySelector('#status');
const json = async (url) => {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`${r.status} ${url}`);
  return r.json();
};

try {
  const catalog = await json('../content/catalog.json');
  const label = new Map(catalog.items.filter((i) => i.kind === 'hanzi').map((i) => [i.text, i.label?.en ?? '']));
  const hanzi = {};
  await Promise.all(MNEMONIC_CHARS.map(async (ch) => {
    hanzi[ch] = await json(`../content/glyphs/hanzi/${ch.codePointAt(0).toString(16)}.json`);
  }));
  const main = document.querySelector('main');
  for (const ch of MNEMONIC_CHARS) {
    const row = document.createElement('div');
    row.className = 'row';
    row.innerHTML = `<b>${ch}<br><small style="font-size:.8rem">${label.get(ch) ?? ''}</small></b>` +
      [['shown', 'on', 'Shown'], ['faint', 'on', 'Faint'], ['hidden', 'on', 'Hidden'], ['shown', 'off', 'Character alone']]
        .map(([ink, pic, name]) => `<figure data-ink="${ink}" data-pic="${pic}">${mnemonicSVG(ch, { hanzi })}<figcaption>${name}</figcaption></figure>`)
        .join('');
    main.append(row);
  }
  status.textContent = `${MNEMONIC_CHARS.length} drawings.`;
} catch (e) {
  status.textContent = `Couldn't load: ${e.message}`;
}
