// Picture mnemonics for 中文 matching: a drawing whose parts follow the character's own strokes (山's
// three uprights are three peaks, 人's two strokes a walker's legs), so the character can be seen in
// the picture and the picture in the character. Each is drawn in the glyph's own 1024 box, y down (the
// hanzi data's y flipped, as glyph.js draws it), so the outline sits exactly where the picture expects
// it. Parts that follow a stroke are drawn along its median (`m(i)`), from the same data as cards and
// tracing. Original drawings: the links are the characters' traditional pictographic origins.
//
// Every picture must read as its meaning on its own, with the character hidden (the parent's "Hidden").

const SAGE = '#7f9f7b';
const SAGE_LIGHT = '#a7bf9f';
const SNOW = '#f7f3ea';
const SAND = '#e8d3a3';
const SOIL = '#d9c3a0';
const GROUND = '#e6dccb';
const BARK = '#a8705a';
const BARK_LIGHT = '#c4906f';
const GOLD = '#f0cf7a';
const GOLD_DEEP = '#e3b65b';
const FLAME = '#e8a36a';
const ROSE = '#d9a99b';
const LIP = '#c98b7b';
const MOUTH = '#8a5046';
const SKIN = '#e5bfa3';
const BLUE = '#6f8fad';
const WATER = '#9fbcd6';
const WATER_LIGHT = '#c9dbea';
const SKY = '#dfe7ee';
const CLOUD = '#b9c6d2';
const TERRA = '#c98b6b';
const SLATE = '#5f6f7d';
const HALO = '#fbf8f2';   // the tile colour

const line = (d, color, width, extra = '') =>
  `<path d="${d}" fill="none" stroke="${color}" stroke-width="${width}" stroke-linecap="round" stroke-linejoin="round" ${extra}/>`;
const shadow = (cx, cy, rx, ry = 26) => `<ellipse cx="${cx}" cy="${cy}" rx="${rx}" ry="${ry}" fill="${GROUND}"/>`;
const drop = (x, y, s = 1, color = WATER) =>
  `<path d="M${x} ${y - 70 * s} C${x + 12 * s} ${y - 40 * s} ${x + 38 * s} ${y - 12 * s} ${x + 38 * s} ${y + 14 * s} A${38 * s} ${38 * s} 0 0 1 ${x - 38 * s} ${y + 14 * s} C${x - 38 * s} ${y - 12 * s} ${x - 12 * s} ${y - 40 * s} ${x} ${y - 70 * s} Z" fill="${color}"/>`;
const stick = (m, i) => line(m(i), BARK, 92) + line(m(i), BARK_LIGHT, 34, 'opacity=".55"');

const DRAW = {
  // Three peaks rise where the three uprights stand, the middle one tallest, snow on the tops.
  山: () => `${shadow(515, 892, 470, 28)}
    <path d="M60 880 L230 470 L360 640 L515 110 L680 640 L830 380 L975 880 Z" fill="${SAGE_LIGHT}"/>
    <path d="M360 640 L515 110 L560 880 L300 880 Z" fill="${SAGE}" opacity=".35"/>
    <path d="M515 110 L452 330 L490 300 L515 330 L545 300 L580 330 Z" fill="${SNOW}"/>
    <path d="M830 380 L790 480 L815 465 L835 485 L860 470 Z" fill="${SNOW}"/>
    <path d="M230 470 L196 552 L218 538 L238 556 L262 545 Z" fill="${SNOW}"/>`,

  // The sun, with the character's frame inside its disc.
  日: () => {
    const rays = Array.from({ length: 8 }, (_, i) => {
      const a = (i * Math.PI) / 4;
      const p = (r) => `${(500 + r * Math.cos(a)).toFixed(0)} ${(535 + r * Math.sin(a)).toFixed(0)}`;
      return `M${p(385)} L${p(470)}`;
    }).join(' ');
    return `${line(rays, GOLD_DEEP, 36)}<circle cx="500" cy="535" r="335" fill="${GOLD}"/>`;
  },

  // A crescent moon in a pale night sky, with two stars; the character's curve is the crescent's back.
  月: () => `<rect x="40" y="40" width="944" height="900" rx="120" fill="${SKY}"/>
    <path d="M610 70 A440 440 0 1 0 640 930 A360 360 0 0 1 610 70 Z" fill="${GOLD}"/>
    <path d="M820 200 l18 40 l44 6 l-32 30 l8 44 l-38 -22 l-38 22 l8 -44 l-32 -30 l44 -6 Z" fill="${GOLD_DEEP}"/>
    <path d="M870 640 l12 26 l28 4 l-20 20 l5 28 l-25 -14 l-25 14 l5 -28 l-20 -20 l28 -4 Z" fill="${GOLD_DEEP}"/>`,

  // A tree: leaves above the branch, the trunk down the middle, roots spreading in the soil below.
  木: (m) => `<rect x="40" y="470" width="944" height="470" rx="60" fill="${SOIL}"/>
    <path d="M40 500 Q 512 455 984 500" fill="none" stroke="${SAGE}" stroke-width="40" stroke-linecap="round"/>
    ${line(m(2), BARK, 52)}${line(m(3), BARK, 52)}
    ${line(m(1), BARK, 92)}
    <path d="M500 40 C 760 40 900 160 860 300 C 900 420 700 440 600 400 C 560 430 440 430 400 400 C 300 440 100 420 140 300 C 100 160 240 40 500 40 Z" fill="${SAGE}"/>
    ${line(m(0), BARK, 40)}`,

  // Flames, the two short strokes sparks leaping out.
  火: () => `${shadow(500, 905, 330, 22)}
    <path d="M500 60 C640 230 840 380 800 640 C770 820 640 900 500 900 C330 900 200 800 200 620 C200 470 300 420 330 300 C380 380 400 420 430 430 C450 300 430 180 500 60 Z" fill="${FLAME}"/>
    <path d="M500 420 C590 520 680 610 640 760 C610 850 560 880 500 880 C420 880 360 830 360 740 C360 640 440 600 500 420 Z" fill="${GOLD}"/>`,

  // Water: a pool with ripples, a stream pouring into it and splashing out to both sides.
  水: (m) => `<rect x="40" y="40" width="944" height="900" rx="120" fill="${WATER_LIGHT}"/>
    <g fill="none" stroke="${SNOW}" stroke-width="22" stroke-linecap="round" opacity=".9">
      <path d="M110 170 q 60 -40 120 0 t 120 0 M680 130 q 60 -40 120 0 t 120 0 M120 900 q 60 -40 120 0 t 120 0 t 120 0 M620 900 q 60 -40 120 0 t 120 0"/>
    </g>
    ${line(m(0), WATER, 110)}${line(m(1), WATER, 76)}${line(m(2), WATER, 66)}${line(m(3), WATER, 76)}
    ${drop(170, 300, 0.7, WATER)}${drop(870, 330, 0.6, WATER)}${drop(250, 640, 0.5, WATER)}${drop(800, 520, 0.5, WATER)}`,

  // A face saying "ah": the character's frame is the open mouth, with lips, teeth and a tongue.
  口: () => `<circle cx="500" cy="500" r="470" fill="${SKIN}"/>
    <circle cx="300" cy="170" r="40" fill="${SLATE}"/><circle cx="700" cy="170" r="40" fill="${SLATE}"/>
    <circle cx="170" cy="560" r="60" fill="${ROSE}" opacity=".6"/><circle cx="830" cy="560" r="60" fill="${ROSE}" opacity=".6"/>
    <rect x="190" y="270" width="620" height="540" rx="230" fill="${LIP}"/>
    <rect x="290" y="370" width="420" height="340" rx="140" fill="${MOUTH}"/>
    <rect x="335" y="370" width="330" height="58" rx="20" fill="${SNOW}"/>
    <ellipse cx="500" cy="655" rx="140" ry="58" fill="${ROSE}"/>`,

  // A walker: the two strokes are his legs, mid-stride, under a tunic, with a head above.
  人: (m) => `${shadow(520, 905, 470, 26)}
    ${line(m(0), BLUE, 96)}${line(m(1), BLUE, 96)}
    <ellipse cx="80" cy="815" rx="70" ry="34" fill="${SLATE}"/>
    <ellipse cx="975" cy="822" rx="70" ry="34" fill="${SLATE}"/>
    <path d="M430 170 L590 170 L650 500 L360 500 Z" fill="${TERRA}"/>
    ${line('M445 200 L330 420', TERRA, 60)}${line('M575 200 L690 410', TERRA, 60)}
    <circle cx="322" cy="440" r="38" fill="${SKIN}"/><circle cx="700" cy="428" r="38" fill="${SKIN}"/>
    <circle cx="510" cy="92" r="82" fill="${SKIN}"/>`,

  // Rain: a cloud along the top, drops falling where the four dots are.
  雨: () => `<ellipse cx="520" cy="920" rx="400" ry="40" fill="${WATER_LIGHT}"/>
    <path d="M160 470 C60 470 60 330 170 320 C170 190 330 150 410 220 C450 110 650 100 690 220 C780 160 900 240 860 340 C960 360 950 470 860 470 Z" fill="${CLOUD}"/>
    ${drop(360, 540, 0.8)}${drop(355, 680, 0.8)}${drop(645, 520, 0.8)}${drop(640, 660, 0.8)}
    ${drop(500, 800, 0.7)}${drop(230, 820, 0.6)}${drop(790, 800, 0.6)}`,

  // Counting sticks: one, two, three.
  一: (m) => stick(m, 0),
  二: (m) => stick(m, 0) + stick(m, 1),
  三: (m) => stick(m, 0) + stick(m, 1) + stick(m, 2),

  // A sheep's face: curly horns where the two top dots are, wool between them, ears along the long
  // stroke, the face down the upright.
  羊: (m) => `<path d="M120 640 C160 560 300 560 380 600 C300 660 190 690 120 640 Z" fill="${SNOW}" stroke="#d8cfc0" stroke-width="12"/>
    <path d="M900 640 C860 560 720 560 640 600 C720 660 830 690 900 640 Z" fill="${SNOW}" stroke="#d8cfc0" stroke-width="12"/>
    <path d="M510 230 C660 230 720 330 700 520 C690 720 620 940 510 940 C400 940 330 720 320 520 C300 330 360 230 510 230 Z" fill="#efe6d8" stroke="#d8cfc0" stroke-width="12"/>
    <g fill="${SNOW}" stroke="#d8cfc0" stroke-width="12">
      <circle cx="380" cy="260" r="80"/><circle cx="640" cy="260" r="80"/><circle cx="510" cy="220" r="95"/>
    </g>
    ${line(m(0), SAND, 58)}${line(m(1), SAND, 58)}
    <circle cx="420" cy="380" r="26" fill="${SLATE}"/><circle cx="600" cy="380" r="26" fill="${SLATE}"/>
    <ellipse cx="510" cy="870" rx="70" ry="40" fill="${ROSE}"/>`,

  // A fish leaping out of the water, nose up: fins at its sides, a forked tail, the four dots its splash.
  魚: () => `<path d="M60 800 Q 180 760 300 800 T 540 800 T 780 800 T 980 800 L980 960 L60 960 Z" fill="${WATER_LIGHT}"/>
    <path d="M500 650 L330 830 Q 500 760 500 760 Q 500 760 670 830 Z" fill="${BLUE}"/>
    <path d="M260 430 L120 520 L270 540 Z" fill="${BLUE}"/><path d="M740 430 L880 520 L730 540 Z" fill="${BLUE}"/>
    <path d="M500 40 C640 90 760 260 750 430 C740 560 640 660 500 700 C360 660 260 560 250 430 C240 260 360 90 500 40 Z" fill="${WATER}"/>
    <g fill="none" stroke="${BLUE}" stroke-width="14" opacity=".45">
      <path d="M330 420 q 40 40 80 0 q 40 40 80 0 q 40 40 80 0 q 40 40 80 0 M370 530 q 40 40 80 0 q 40 40 80 0 q 40 40 80 0"/>
    </g>
    <path d="M300 300 C 400 330 600 330 700 300" fill="none" stroke="${BLUE}" stroke-width="16" opacity=".6"/>
    <circle cx="420" cy="190" r="34" fill="${SNOW}"/><circle cx="424" cy="192" r="16" fill="${SLATE}"/>
    <path d="M470 70 Q 500 95 530 70" fill="none" stroke="${SLATE}" stroke-width="14" stroke-linecap="round"/>
    ${drop(130, 760, 0.7)}${drop(890, 760, 0.7)}`,

  // A bird perched on a branch: beak at the top dot, wing and tail sweeping right, its legs down to four toes
  // gripping the branch, the four dots (claws, in the character's early forms).
  鳥: (m) => `${line('M40 800 Q 500 770 984 800', BARK, 64)}
    <path d="M330 170 C450 120 640 140 680 260 C700 340 690 420 660 470 C780 520 880 560 900 640 C820 700 760 740 680 760 C560 790 420 760 340 690 C270 620 270 480 300 400 C290 320 290 230 330 170 Z" fill="${TERRA}"/>
    <path d="M330 175 L200 230 L320 260 Z" fill="${GOLD_DEEP}"/>
    <path d="M420 470 C560 450 700 500 760 600 C660 640 520 620 430 560 Z" fill="${BARK_LIGHT}"/>
    <circle cx="430" cy="250" r="28" fill="${SNOW}"/><circle cx="430" cy="252" r="13" fill="${SLATE}"/>
    ${line('M380 720 L300 760 M380 720 L370 770 M560 740 L500 760 M560 740 L600 760', GOLD_DEEP, 26)}
    ${[7, 8, 9, 10].map((i) => line(m(i), GOLD_DEEP, 40)).join('')}`,
};

/** The characters that have a drawing, as they appear in hanzi glyph refs. */
export const MNEMONIC_CHARS = Object.keys(DRAW);

export function hasMnemonic(char) {
  return Object.hasOwn(DRAW, char);
}

/**
 * SVG for a character's mnemonic: the picture (`.mn-pic`), a pale halo (`.mn-halo`) so the character reads over
 * the picture's colours, and the character's outline (`.mn-ink`), from the same stroke data as cards and tracing.
 * CSS decides how much of each shows (`data-ink`, `data-pic` on a parent), so a tap can fade one in (calm rule
 * 2). Empty if the character has no drawing or no data.
 */
export function mnemonicSVG(char, glyphs) {
  const g = glyphs?.hanzi?.[char];
  if (!g || !hasMnemonic(char)) return '';
  const m = (i) => 'M' + g.medians[i].map(([x, y]) => `${x} ${g.y_flip - y}`).join(' L');
  const outline = g.strokes.map((d) => `<path d="${d}"/>`).join('');
  const flip = `transform="translate(0, ${g.y_flip}) scale(1, -1)"`;
  return `<svg class="mnemonic" viewBox="0 0 ${g.box} ${g.box}" aria-hidden="true">` +
    `<g class="mn-pic">${DRAW[char](m)}</g>` +
    `<g class="mn-halo" fill="${HALO}" stroke="${HALO}" stroke-width="36" stroke-linejoin="round" ${flip}>${outline}</g>` +
    `<g class="mn-ink" fill="currentColor" ${flip}>${outline}</g></svg>`;
}
