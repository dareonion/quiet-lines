# Quiet Table: a calm learning app for young children

`AGENTS.md` is a symlink to this file; edit here. If `PRIVATE.md` exists (it's gitignored), read it
too: it holds the owner's deployment, family details and status, which stay out of the public repo.

Quiet Table (named Quiet Lines until 2026-11-30, when it had grown past tracing) is an offline
home-screen web app (PWA) for an iPad. The repo, the public address (`/quiet-lines/`) and the photo
database keep the first name: GitHub doesn't redirect a renamed Pages site, and the photos are
stored under a name built from the address. It covers numbers, English letters
and Traditional Chinese characters, forgiving finger tracing, free drawing, early number games, and
jigsaws of a family's own photos. It's aimed at
children of about 2 to 4. It runs two ways from one codebase:
- **Hosted:** a static site (GitHub Pages) with a built-in, computer-generated voice pack.
- **Self-hosted:** the FastAPI server, with a family's own voices recorded on the `/record` page.

## Calm rules (every screen is checked against these)

1. Muted, warm palette on an off-white "paper" background. No neon, no flashing, except Bus stop's board,
   whose 即將進站 blinks up to three times as a bus comes (the owner's asking, 2026-12-16; rule 2).
2. Motion only in direct response to the child's touch, at most 300 ms. No idle animation, bouncing,
   particles or confetti, and no shaking on mistakes. Bus stop's buses are the exception, at the owner's
   asking (2026-12-16, Content decisions): a bus drives off and the next drives up in about 1.7 s after the
   bus button, or, with Come by themselves (a parent setting), buses cross on their own, about 2 s each,
   once the question has been said or has failed to play. As each bus becomes the one coming now, the
   board leads its 即將進站 in behind a bus icon, scrolling, then blinks it up to three times, about 5 s in all if
   uninterrupted, as a real board does.
3. Sound only when the child does something: the item's voice clip and at most one soft tone. A new
   clip stops the previous one; clips never overlap. No music and no per-tap effects. A tap may say a
   short sequence where the owner chose one: counting's last object, the quiz's right picture ("ball…
   b"), a consonant card's letter ("B… b") and 中文 matching's 木 日 月 口 ("木… 樹"). The tones are the puzzles' and
   Words to make's click as a piece or letter lands, and Bus stop's fare reader's one beep (2026-12-17).
4. No rewards economy: no stars, points, streaks, stickers, scores, timers or unlocks. When a trace is
   finished, the glyph fills in softly and the voice says its name once. Then the app waits.
5. Nothing autoplays or auto-advances. A screen offers at most 12 content choices (6 until
   2026-11-27, when more per screen was asked for); a Home button and, where needed, big prev/next
   arrows don't count toward that. A puzzle's pieces are one activity (the owner's choice on 2026-11-30,
   when every piece was asked to be out at once), like a ten-frame's counters, and so are a word's
   loose letters (2026-12-11). Targets are at
   least 88 pt with wide spacing; for a puzzle piece that means its body, since overlapping pieces
   can leave less of it exposed (Big puzzles). The child never has to read text to get around, and can always leave or start
   over without an adult, except at the end of Last one, which a parent sets (Content decisions).
   Bus stop's buses come by themselves (rule 2) until 45 s after the last tap.
6. No fail states. Ink always appears, and ink off the path fades out. There is no "wrong" sound,
   and the child can make marks freely whether or not a trace completes. The exceptions are parents'
   choices: with Trace counts set to Bold line only, a light Pencil stretch doesn't count toward the
   trace (Content decisions, Pencil line), and with Bear's bowl set to After a match, › waits for
   Bear's match (Home and Back still leave; Content decisions, Bear's bowl). Bus stop's › waits for the
   catch (the owner's choice: quick taps kept changing the round), and with Come by themselves the wanted bus,
   not waved at in time, goes by; it comes again a bus or two later (Content decisions, Bus stop).
7. Lessons need no network once the app is saved for offline use: their files come from the saved copy.
   A file the saved copy lacks is asked of the site: before installing finishes, a clip not yet saved,
   and during a release handover a file the new release doesn't have (Known limits).
   The other network use is installing and checking for and downloading updates; a check can start
   when the app comes back on screen, mid-lesson included. No ads, external links, accounts or analytics.
8. The parent area sits behind a 3-second press-and-hold on a small corner icon. Use iPadOS Guided
   Access, which has its own time limit, to keep the child in the app and to end sessions. The app
   has no timer of its own; Last one (the same hold on any screen's Home button, or a button in the parent
   area) ends a session at a finished activity instead.

Basis (inference from commonly cited OT pre-writing norms, Beery VMI): vertical line about 2 y,
horizontal about 2.5 y, circle about 3 y, cross about 4 y, square and triangle 4.5–5 y. Tracing is
big, very forgiving finger tracing. Letters and characters are exposure, not handwriting practice.

## Layout

- `app/`: the PWA. Static, no build step, ES modules. `content/catalog.json` is the contract between
  the app, the recorder and the server:
  - `clips`: clip id → `{lang: "en"|"zh", text, prompt}`. Ids match `^[a-z0-9][a-z0-9._-]{0,63}$`.
    A letter's sound (`sound.b.en`) and quiz question (`quiz.b.en`) also carry `ipa`, and the
    question `at: start|end`; the voice generator says the sound with SSML `<phoneme>`.
  - `items`: `{id, kind: shape|number|letter|hanzi, glyph: "latin:<name>"|"hanzi:<char>", label?,
    emoji?, word?, count_emoji? and count_clips? (numbers 1–40: {en, zh}, said after the last
    object), teen_clips? (11–40: {en, zh}, "ten and four more", "twenty and four more", said after it), strokes? (hanzi), clips: {en?, zh?, word?, ask?, askword?, gloss?}, trace}`.
    The 15 matched characters' `ask` is 中文 matching's question; 木 日 月 口 add `askword` (the question by the
    everyday word) and `gloss` (the word). Letters add `lower`
    ("latin:a"–"latin:z"), `words` ({word, emoji or art, clip, ipa, first, last, quiz, also?}; `art` names a drawing in
    `app/js/art.js`, for a word with no emoji: igloo, quilt, zipper (drawn on 2026-11-29: the only
    zipper emoji, 🤐, is a face, and the owner found it odd); the first is
    the item's own `word`; `also` lists other names a child gives the picture) and `phonics` ({ipa, at, first, last, sound, prompt}: the quiz's sound and
    clips). Every item opens a card; tracing starts from the card.
  - `content/glyphs/latin.json` holds SVG path strokes in a 100-unit box, in stroke order, each
    drawn in its writing direction (M L H V C Q Z only, one M per stroke). Lowercase: ascenders at
    y=12, x-height y=34, baseline y=80, descenders to about y=95. The dots of i and j are
    zero-length lines (round caps), traced by a tap (`engine.js`).
  - `content/glyphs/hanzi/<codepoint>.json` comes from `uv run scripts/vendor_hanzi.py`. The data is
    hanzi-writer-data@2.0.1 under the Arphic Public License, kept in that folder: filled outlines plus
    medians, in a 1024 box, y up. Cards, pickers and the trace guide all draw from this data
    (`app/js/glyph.js`), never a font.
- Puzzles (`app/js/photos.js`, `app/js/jigsaw/`, `app/js/screens/photos.js` and `puzzle.js`): a
  parent adds photos from the iPad's Photos in the parent area (`screens/parent-photos.js`). They
  stay on the iPad, in IndexedDB (database `quiet-lines:<app folder>`; stores `photos` for metadata,
  `thumbs` and `images` for JPEG bytes). They're never uploaded and never in a release, and the
  service worker never sees them. `jigsaw/cut.js` cuts a photo into pieces (a closed outline plus a
  home rectangle in board units; any later cutter, such as fun shapes or people's outlines, returns the
  same format; `style: 'wavy'` is the first), and `jigsaw/board.js` lays out the board and slots, chooses
  a big puzzle's grid for the iPad (`chooseGrid`), fans the pieces out overlapping when they don't fit side
  by side, and moves pieces (into the frame, or in free mode joined into groups that move as one). Both are pure
  and tested with `node --test`.
- 中文 matching (`app/js/match.js`, pure and tested: the sets, decks and what may share a round;
  `app/js/mnemonics.js`, the drawings; `app/js/screens/match.js`): opened from a button on the 中文 picker's
  bar. `app/debug/mnemonics.html` is the drawings' contact sheet (not in the offline release).
- Number play (`app/js/play.js`, pure and tested; `app/js/screens/play.js`, `dots.js`, `bowl.js`,
  `pond.js`, `compare.js`, `bus.js`): a Home tile with a picker of activities. `app/js/prompt.js` lets a tap ask for one
  spoken question on the next screen (the letters quiz, Bear's bowl, Which has more?, Bus stop and 中文 matching's
  spoken games), so a direct load,
  reload or history visit says nothing. Bus stop's stops, routes and bus sequence are in `app/js/bus.js` (pure and
  tested), its drawings in `app/js/bus-art.js`, and its signs' hand-drawn LED dot font in `app/js/led.js` (pure and
  tested).
- Tracing ink (`app/js/trace/ink.js`, pure and tested): how Pencil pressure sets the child's ink width, and
  the parent area's pressure readout (Content decisions, Pencil line).
- Fitting the screen: the puzzle, tracing and drawing re-fit when their own element changes size
  (`app/js/resized.js`), not on the window's resize event. Turning the iPad can fire that event before the
  page has its new size, with none once it settles (2026-11-30: a puzzle turned back to landscape was dealt
  for the portrait height, some pieces out of sight).
- The child's name (`app/js/name.js`, pure and tested: cleaning it, its letters, and drawing a word in the glyphs'
  strokes): the parent area's field; the name is made in Words to make (Content decisions).
- Words to make stores the words and pictures in `app/js/words.js`. The layout and placement rules in
  `app/js/make.js` and the listening deck in `app/js/find.js` are pure and tested. The screens live in
  `app/js/screens/words.js`, `make.js`, `find.js` and `parent-words.js`. The iPad voice picked by
  `app/js/speak.js` says the word and asks the Find question through `sayWord` in `app/js/audio.js`.
  The words' IndexedDB database is `quiet-lines-words:<app folder>`, apart
  from the photos' so neither needs a schema upgrade for the other: stores `words`, `pictures` and `takes` (empty
  until a word can be recorded).
- Last one (`app/js/lastone.js`, `app/js/screens/goodnight.js`, `app/js/hold.js` for the parent hold that
  Home and the goodnight screen share): its state is in sessionStorage and changes only on taps, never on a
  route (Content decisions). The hold on Home is there too, on the document, so a new screen gets it with its
  `data-act="home"` button.
- `app/debug/glyphs.html` is the contact sheet: every glyph with numbered starts and direction arrows.
  It isn't part of the offline release.
- `src/toddler_ipad/`: FastAPI. Serves `app/` at `/`, the release-stamped `/sw.js`, `/release.json`,
  `/audio/<clip>.m4a` (the active take), and the recorder API. The audio files live under
  `data/recordings/` (raw takes and processed `.m4a`), and `data/recordings.db` (SQLite) holds the
  takes' metadata and which take is active. Back up both together. Audio goes through ffmpeg.
- `voices/`: the hosted build's computer-generated voices.
  - **Packs:** one pack per voice per language: `voices/<pack-id>/` with `pack.json` (lang, label, Azure
    voice, default), `approved.json` (clip id → SHA-256 of the approved file: one a person heard,
    an S0 regeneration that matched a heard one, or one the owner approved unheard; see Voices),
    `source.json` (how each clip was made), optional `recipes.json` (per-word fixes, see
    `scripts/generate_voices.py`), and the `.m4a` files. `voices/voices.json` and `voices/CREDITS.md`
    are the shared disclosure and terms.
  - **Defaults:** Jenny (English) and HsiaoChen (中文). A parent can switch per language. A clip missing
    from the chosen voice plays in that language's default.
  - **Hosted audio:** published at `audio/<pack-id>/<clip>.m4a`.
- `voices-heard/` is gitignored: the free-tier files people listened to, kept so the paid-tier release
  can be matched against them.
- `data/` is gitignored: raw takes, processed audio and `recordings.db`. Recordings are personal and
  never go in git.
- `live/` is gitignored: `live/current` points at the snapshot the self-hosted server runs and serves
  (see Deploy).

## Content decisions

- 111 items and 626 clips: 13 shapes (the balloon and ice cream came on 2026-11-23; the ice cream's
  English reuses the letter I's "ice cream"), 0–40, A–Z with a–z and 107 picture words, and 31
  characters. The 2026-11-27 letters work added 126 English clips (74 words, 26 sounds, 26
  questions; words that already had a clip reuse it, e.g. 9️⃣ nine is `num.9.en`), and igloo,
  quilt, iguana and ladybug, less insect, three more (2026-11-28). The 2026-11-29 number work
  added 130 (65 per language: 11–20, "ten and … more", Bear's bowl, the pond), Which has more? 12
  (2026-12-10), 21–40 120 (2026-12-11; 60 per language), Bus stop 46 (2026-12-16; 23 per language), 中文 matching 23
  (2026-12-16; 中文 only), and Bus stop's 30 of 2026-12-17 (15 per language: 20 for the third stop, 4 for 630 and 6 for 262區). Every item is
  traceable: 魚 鳥 馬 雨 (8 to 11 strokes) were look-and-listen until 2026-11-23, when they were
  asked for.
- 花 was replaced by 耳: the data has the mainland 7-stroke form (3-stroke 艹), and Taiwan's
  standard is 8 strokes. Picture words: I is 🍦 ice cream and V is 🚐 van ("insect" and "violin" were
  the draft's picks).
- Taiwan stroke check (web research against Ministry of Education sources): all 31 stroke counts
  match. 馬 is reordered by `TAIWAN_ORDER` in `scripts/vendor_hanzi.py`. Known small form differences
  are listed there: 四 and 日 lack Taiwan's tiny end hook, 雨's inner dots are mainland-style, and 耳's
  MoE sources disagree.
- Counting says the running count in the chosen language(s) ("both": English then 中文 on every
  tap). The last object says what was counted instead, in the same language(s): "five turtles",
  五隻烏龜 (2026-11-23; the measure words are 顆 for round fruit, 條 for fish, 隻 for
  animals, 根 for carrots and bananas, and 2 is 兩). Unless every chosen language's phrase can play
  (a self-hosted copy without them recorded), it says the number again, as before. "Count again"
  resets the frame. Once the count is done, any object says the total again.
- 11–20 (asked for on 2026-11-29: the owner's child counts sets of up to 19, touching each): teens
  are "ten and some more" (Common Core K.NBT; Mandarin says it aloud, 十四 is ten-four). They count
  on two ten-frames. The second frame waits, faded, until the first ten are counted; then the first
  frame is outlined as a group of ten. The last object says "fourteen cookies… ten and four more" /
  十四片餅乾…十片，再加四片 (20: "ten and ten more"). Until 2026-12-11 the "ten and … more" came first;
  the owner asked for the number first. Ten objects in a frame are one activity, not ten choices
  (calm rule 5); 40 is four.
- 21–40 (asked for on 2026-12-11, "have the numbers tracing go up to 40"; built as full number items,
  counting included, which the owner then confirmed over Codex's numeral-and-trace-only idea): the same, a frame at a time, on three frames (21–30) or four (31–40). Each frame
  waits, faded, until the one before it is full. Every full ten is outlined as it fills, the last one
  too, so 30 ends with three outlined tens (since 2026-12-11, 10's lone frame included; before, only a
  frame with another after it was, Codex's critiques). The end says the count, then the full frames
  and the rest: "twenty-four pigs… twenty and four more" / 二十四隻豬…二十隻，再加四隻
  (30: "twenty and ten more", 40: "thirty and ten more", as 20 is "ten and ten more"). The clip ids
  keep the `teen.` prefix. In landscape the frames stand upright in a row, two columns of five (the
  first five fill the left column); in portrait they lie in a column; the numeral sits beside them and
  shrinks first (about 120 px on the 1024 × 768 iPad with 40). Counters are 88 to 104 pt, sized from
  the card body's real size (container units). The 123 picker has four pages: 0–10, 11–20, 21–30 and
  31–40. Twenty more count pictures, each one object per tile (🍒 and 🫐 were dropped: they show two
  cherries and a cluster), each with its Taiwan measure word (輛 for cars and buses, 棵 for trees, 艘
  for boats, 個 for donuts, 片 for leaves; 艘 is sāo in Taiwan, 蝸 guā). A window too short for the
  frames (a Safari tab with its toolbars) scrolls inside the card body, under the bar. Split View is
  too narrow for three or four frames at 88 pt, as it is for two.
- Every item opens a card (shapes too, so a child can hear a shape's name without tracing it).
- Puzzles (asked for on 2026-11-28):
  - **Where:** a Home tile, shown once a photo has been added (a Home tile rather than a separate app,
    so Guided Access doesn't lock the child out of either).
  - **Photos:** a parent adds them from the iPad's Photos. Each is centre-cropped to between 3:4 and
    4:3, shrunk to 2048 px and re-encoded as JPEG, which also drops its EXIF and location. Up to 24.
  - **Pieces:** 4, 6, 9 (default), 12, 16, 20 or 24 (16–24 asked for on 2026-11-29), classic or wavy
    (a parent setting: wavy edges are gentle waves with no knob). Above 12, `chooseGrid` measures this
    iPad both ways up and takes the exact count's squarest grid whose pieces reach 88 pt, else the
    nearest count that does (see Turned pieces for where 24 becomes 25).
  - **Turned pieces** (asked for on 2026-11-29; that evening the owner asked that pieces turned the same way join too) is off by default. When a parent switches it on, a
    short tap silently turns a piece or group a quarter turn clockwise. A single piece turns about its
    body centre in 200 ms (instantly near an edge). A group turns instantly about its outline centre.
    Pieces fit the frame upright. In free play, neighbours turned the same way join at the matching
    edge in any of the four orientations. Turn the assembled photo upright to finish. Each
    opening deal has a turned piece and an upright piece (two upright neighbours in free play).
    Square slots keep turned outlines off the board. Where square slots for every piece don't fit side
    by side at 88 pt, even a small puzzle's pieces fan out (Big puzzles). Across the six
    tested iPad viewports, the only count change is 24 to 25, for near-square photos: on the 768 × 1024
    iPad for photo width/height ratios of about 1.00 to 1.04 with turning off and 0.89 to 1.16 with it
    on, and on the 744 × 1133 iPad for about 0.96 to 1.03 with turning on (measured 2026-11-30 at
    steps of 0.0025; before the fans, only the 768 × 1024 iPad with turning on, 0.89 to 1.04).
  - **Big puzzles** put every piece out at once (asked for on 2026-11-30: "can you make all the
    pieces visible?"; the owner chose pieces at their usual size, partly overlapping, over smaller
    pieces side by side). Until then at most 12 were out and the rest came one per placement.
    - When the side-by-side slots (up to 12, 88 pt or more) can't hold every piece, the pieces lie
      around the board in overlapping rows, like fanned cards. Each is covered only by later pieces
      in its row and the rows below, so at least half of every piece's body shows at the start.
    - The board keeps its size where that fits and otherwise shrinks only as far as it must.
      Measured on 2026-11-30 at the six tested iPad viewports and the photo shapes sampled in
      `board.test.js` (old sizes in `tests/puzzle-tray-sizes.csv`): pieces kept at least 95% of their
      old size except in seven sampled 24-piece settings (89–93%), each listed in the test. Unsampled
      shapes can fall short too (a 1.0875 photo on the 744 × 1133 iPad, turning on: 89%). Bodies stay
      88 pt or more, and in the sampled deals the most covered piece still showed 58% of its picture.
      The fan is measured for the stricter of the two edge styles, so a classic puzzle can get 25
      pieces where its own edges would allow 24.
    - A touch on a loose piece's visible part takes that piece; the 16-pt allowance applies only where
      no loose piece is under the finger (a held or placed piece isn't a candidate). An exposed part
      can be narrower than 88 pt (one sampled piece's was 80 pt wide).
    - Turning the iPad keeps an untouched deal fanned (free play) or re-deals the loose pieces into
      the new fan (frame). Once play starts, pieces pile and spread as the child moves them.
  - **Play:** the pieces start in slots around the board, never on it, and never within snapping
    distance of their place (tested at iPad sizes; a window far too small for 88-pt pieces can
    leave one near). A piece dropped within half its shorter side (at least 56 pt) of its
    place glides in (200 ms) and stays; anywhere else it stays where dropped. The play area is a faint
    tray, and a dragged piece stops whole at its edge (it used to slide out of sight under the buttons).
  - **The frame** can show a faint copy of the photo, the pieces' shapes, both or neither (an empty
    frame), as the parent chooses.
  - **"To each other"** (a parent setting, added the same day): no frame. A piece or group dropped
    within that distance of where it belongs next to a neighbour glides to it and joins; anything
    else that then fits joins too. A piece or group another finger is holding is left out until it
    is dropped. A group moves, and stops at the tray's edge, as one. A group wider or taller than
    the tray stays centred along that dimension. When all are one upright group the photo can't be moved.
    A group can come to rest over a loose piece (after a rotation, say); the child moves it to find
    the piece.
  - **The end:** once the photo is whole and upright, the seams fade and the photo grows to fill the
    tray, 12 pt in from its nearer edges (both 300 ms from the drop or tap that finished it; asked for on
    2026-11-29). Home, Back and Start over stay (with Last one, only the moon). The pieces then give way to the photo under them, drawn
    at the grown size, so it is sharp and seamless.
  - **Sound:** a light click as a piece lands in place or joins another (asked for on 2026-11-28; a
    parent setting turns it off). It is calm rule 3's one soft tone, after the child's own drop, never
    on a tap. It is made in the browser (`click()` in `app/js/audio.js`), not a file. No voice: a photo
    has no clip.
  - **Start over** appears once a piece is placed (or joined), so a fresh puzzle shows only its pieces,
    Home and Back.
- Number play (asked for on 2026-11-29, after research into early-math progressions: Clements &
  Sarama's learning trajectories, the cardinal principle and Give-N, Head Start's ELOF, Ramani &
  Siegler; the owner's child counts to 19 and answers "how many?" with the last number). Counting a
  row doesn't show the next skills, so the first three activities practise them:
  - **Dots:** six cards of 1–5 dots (a die face, a line, a loose scatter, a five-frame), seeing a
    small amount at a glance. A tap says the number; › deals new cards. Dots stay visible: nothing
    flashes or times out.
  - **Bear's bowl:** making a set of N on request ("Can you give Bear three strawberries?" /
    可以給小熊三顆草莓嗎？). The question is said only after a tap (the tile, ›, the ear button or
    Bear's sign, which shows the numeral). A strawberry tapped goes into the bowl, or back, and the
    running count is said (nothing once the bowl is empty; support; stopping at the number is the child's). With Quiet (a parent
    setting, asked for on 2026-12-11, when the said count made it easy) a tap says nothing: a question
    plays on, and only Bear's count and total stop, since the bowl changed under them (his question
    after a mismatch plays on from the moment the total ends, even while its clip loads). Tapping Bear (framed like a
    button) hands him the bowl: he counts it aloud, marking each strawberry as its number is said, and
    names the total ("one, two, three, four. Bear has four strawberries": counting, then the set named,
    the modelling the research favours). When it matches, the bowl fills in softly as the total is
    said, like the quiz's right answer; when it doesn't, he asks again, with no other mark. (Until
    2026-11-29 Bear only said the total, and the owner couldn't tell how to hand over the bowl or
    whether it was right; the parent screen now says how.) A parent setting caps the request at 3, 5 (default) or 10; the supply is two
    more than the cap (up to 12 strawberries: like a frame's counters, one activity, not 12 choices).
    With After a match (a parent setting, asked for on 2026-12-11 after Quiet; default Any time), › is
    faded, like the pond's control that can't act, until Bear has counted the right number, and fades
    again if the bowl changes. It unlocks on Bear's check, not on the bowl alone, so a lit › never
    gives the answer away before he is handed the bowl. Home and Back still leave, and a return brings
    a new request.
  - **More and fewer:** a pond of 0–10 ducks in two rows of five. One control brings a duck in, one
    takes one out ("One more… four ducks"; at zero "no ducks"); the one that can't act is faded.
  - **Which has more?** (asked for on 2026-12-10, from the later strands below; the session had advised
    trying Bear's bowl at 3 and real objects first, and the owner chose to build it): two rows of the same
    picture (🍪 🍎 🧁 🍊), one above the other and lined up from the left, so the extra pictures have no
    partner. Never equal: the 12 pairs with the larger at most 6 and at least half as many again as the
    smaller (1 and 2 up to 4 and 6), each once per deck, the larger on top in half. The question ("Which
    one has more?" / 哪一排比較多？) is said only after a tap (the tile, the ear, ›). A tap on the row
    with more fills it in softly and says "Four is more." / 四個比較多。; it stays filled until the next
    round. The other row says its number, with no mark. A tap names the total rather than counting aloud
    (counting six in both languages took about 7 s; Codex's plan critique). In a narrow window (Split View)
    the pictures shrink to fit a row of six; the row stays at least 88 pt tall. Scattered rows, rows whose
    spread misleads, and "fewer" wait until the child has tried this.
  - **Bus stop** (asked for on 2026-12-16: a bus to wait for at a Taipei stop, and a signal to the driver when it
    comes; getting on waits for a later version, and tapping a fare card came on 2026-12-17, Fare card below). Real routes at three real Taipei stops the
    owner chose, with no stop name anywhere in the app or the repo (the owner's choice: each stop's route list
    could still identify it). Stop A is a curbside pole sign, B an island shelter in a centre bus lane. C (asked for
    on 2026-12-17, with 630 at B) is a real stop for 668, which stops at neither of the others: another island in a
    centre bus lane, drawn as B is, with seven of its own routes passing (Codex's research from the city's boards).
    The owner chose a third stop over adding 668 to B, where it doesn't stop. The 262's short-turn run
    (262區間車, asked for the same day, at B and then at A) is a bus to wait for at both, as it stops at both: 262區 in
    red on its bus, and on the board in its row's colour like every route, as Taipei's boards show it,
    said "two six two shuttle" / 二六二區間車 (the English is an inference from the "262Sh." on the owner's board video;
    Taipei's English names use Shuttle for some 區間 runs). No other variant is in the app. 711 passes at C too but was
    left out: two of the three 中文 voices garbled 七一一 (by a Whisper transcript), so 675 took its place.
    - **Truth to life:** the owner, 17 Dec, adding 262區 at A: "ideally these stops are as true to reality as
      possible". Each stop shows only some of the routes the city's boards list there (7 of 12 at A's side, 9 of 22 at
      B, 8 of 18 at C on 16–17 Dec): the rest are variants, two-digit and colour-named routes, more trunk lines, and
      600 and 711 (above). Told the full lists would need boards of up to 22 rows, the owner chose (17 Dec): "let's
      just leave it at around 7 max on the board for now". So no more routes; B's nine rows and C's eight stay as
      built.
    - **The round:** the question says which bus to wait for (262, 299, 204, 忠孝幹線 or 262區 at A; 262, 254, 630 or 262區 at B; 668 at
      C; each once per deck, never the same twice running at a stop that has more than one). Rounds go A, B, A, C
      (Codex's plan critique), so 668 is a quarter of the rounds. The question ("Wait for bus two six
      two, then wave!" / 我們等二六二公車，來了就招手！) is said only after a tap (the tile, the ear,
      ›). Route numbers are said digit by digit, as Taipei says them (二六二), in English too. Nothing on screen shows
      which bus it is: until 2026-12-27 a card at the top left did (and repeated the question when tapped), and the owner
      took it out "so that he is relying more on hearing the audio". The buses keep their numbers and the board every
      route: the child hears the number, then finds it. The ear says the question again, and asks it after a
      reload, when nothing has been said (as the hand does with Come by themselves).
    - **The buses** (asked for again the same day: "I actually want the buses to move across the screen", then
      two modes) come one at a time, in a mode a parent chooses (`buses`):
      - **Bus button** (default): a bus stands short of the stop. The bus button sends it on: it pulls away (1 s,
        gathering speed) as the next drives in from the left 0.4 s later and slows to a stop (1.3 s), silently.
        The button stays faded until that bus has stopped (asked for: quick taps changed the buses too fast).
        Nothing else moves the road.
      - **Come by themselves** (the owner chose it knowing it breaks calm rules 2, 5 and 6): once the question has
        ended (said, or failed to play, as a clip that can't load does; asked again on the ear while it
        plays, the buses wait for the new one, but once a bus is due asking again doesn't hold it), buses come one at
        a time, each crossing the road in 2 s, slowest (about a fifth of its average speed) as its front passes the
        stop, with 1–2 s of empty road between them (half a second per minute on the board). They go still 45 s after
        the child's last tap (a question ending isn't one; the bus then crossing finishes and no other starts), in the
        background (nothing restarts on the way back) and at the catch. A tap starts them again; the hand on an empty
        road does it, asking the round's question first if it hasn't been said (a reload), and leaving it to a
        question still playing. Before the first question the road is empty and still.
      - Positions come from the clock each frame (`crossing` in `bus.js`), so a slow frame doesn't slow a bus
        and a turn of the iPad keeps it at the same point of its drive.
    - **The board**, a picture rather than a target, is an LED board (Signs, below) listing every route the game has
      at the stop at once, in rough numerical order as Taipei's boards do: the numbered routes, then the trunk line where there is one (asked for
      the same day: first "slowly pages through all the bus routes in rough numerical order and shows when the next
      one of each bus is coming", then, since real boards show only a few rows, "just show a complete list of every
      bus and its upcoming arrival time"). Each row shows 即將進站 for the bus coming now, the minutes until the
      route's next bus, or a special status (below). As a bus becomes the one coming now (the buses moving on, never on opening the screen or a
      new round, nor as buses on their own go still), its 即將進站 comes in at the status column's right edge behind a
      bus icon and scrolls left through the column, a dot at a time, about 50 dots a second, and out at its left
      (3.2 s); then it shows in its place, blinks three times (0.3 s on, 0.3 s off) and stays (`arriveSign` in
      `bus-art.js`). Asked for the same day: "It goes from right to left with a bus icon and then it blinks a
      little", with the timing measured from the owner's video of a shelter board. That board then says it in
      English and starts over; the owner asked for Chinese only, and here it plays once per bus. The next bus starts
      it over: with Come by themselves a bus goes by every 3–4 s, so there the board scrolls most of the time and
      the next bus always cuts the blinks short (two at most, sometimes none), and with the bus button a tap as soon as the
      bus has stopped (1.7 s) cuts the scroll short. Going to the background finishes it. Its rows take turns in
      green, blue and amber, the route and its minutes alike, with statuses in red, as that video's board colours
      them (asked for the same day: "Also do the row colors"; every stop, though the pole board in the earlier photo
      had amber routes and red minutes). That board also pages three rows at a time, and its statuses include a
      terminal departure time (15:30發車); neither was asked for. The minutes step on as buses come, not with a clock:
      the board changes only as the buses move on (with Come by themselves, as each passes, so the next route's 即將進站
      can show on an empty road while the buses are still). Every running route comes by now and then: the other
      buses are dealt from a shuffled pool of the stop's routes that refills when it runs out, so a route's next bus
      can be up to about an hour off in the model at the curb stop and about 80 minutes at the islands (the most seen
      in 400 sampled rounds a stop on 17 Dec was 61, 83 and 79 minutes at A, B and C, and Codex's search found 82 at
      C; median 10 minutes at A, 15 at B, 12 at C); the board
      shows minutes up to 30分. Special statuses, as real boards show them (asked for: "include the 停了 or whatever
      and any other special statuses sometimes"): a bus over 30 minutes off says 尚未發車 (not yet left its terminal;
      the model has no terminals, so this is the app's stand-in) and turns to minutes as it nears
      (about one row in five at B, one in seven at C and one in thirteen at the curb, in those samples); and about half
      the rounds, one of the stop's passing routes (never one that can be the wanted bus) is out for the round, saying
      末班車已過 or 今日未營運, and
      doesn't come. 交管不停靠 and clock times (17:27 到站) were left out. Other buses that really stop there pass too (the
      owner: "It's ok for other similar buses to pass"); a missed wanted bus comes again one or two buses later. In
      a visit's first round the wanted bus is the first or second.
    - **Waving:** a tap on the bus there (standing, coming or crossing; not one pulling away) says its number. The
      hand waves to the driver, as riders in Taipei signal the bus: at another bus it only says that bus's number;
      at the wanted bus it says "Bus two six two is here!" / 二六二來了！, and the bus stops
      and opens its front door: a standing or incoming bus goes on to the stop (300 ms from standing, else its own
      slowing); one on its way out (Come by themselves) stops within 300 ms where it is, if at least half of it was
      still in sight, never more than two thirds of a bus past the stop (so a third of it shows at any window
      width; in the narrowest Split View that third can be under 88 pt wide, about 84 px by Codex's 17 Dec estimate,
      and the hand says the line too). Later, the wave just says its number. The hand acts as the finger comes down
      (a keyboard's click otherwise), so a slow lift can't miss the bus the child saw, nor catch one that came after: one finger at a
      time, never a resting hand while the Pencil is in use (pen.js). A question it asks waits for the lift, since
      iPadOS holds sound back until the first one; a question held back anyway (a keyboard before any touch) doesn't
      start the buses, the next tap does. Then the bus button gives way to the fare reader (below); the hand and the
      bus say the line again; › (faded until the catch) starts a round at the next stop. Home and Back always leave.
    - **Fare card** (asked for on 2026-12-17: "an extra step where [the child] can simulate tapping a payment card";
      options from Codex and a Claude agent, which independently chose this one; the family uses an EasyCard-type
      card, and the owner sometimes gives it to the child to tap on and off). At the catch a reader tile shows: in the
      bus button's place, or with Come by themselves before the hand, which stays where it is. It is a yellow upright
      reader, as in a Taipei workbook's photo (a 2026 guide illustrates three designs for Greater Taipei), with three
      lights, a screen and a pad, and a plain blue card of the app's own beside it
      (no real card's design). A tap (a plain click: the lift has asked sound to wake, and the palm guard drops a
      resting hand's) puts the card on the pad (200 ms), cuts the line still playing and gives one soft flat beep
      (`beep()` in `audio.js`, a 1.5 kHz sine of about 140 ms): at once if sound is running, else only if it resumes
      within 300 ms and no newer sound or silence has come meanwhile. Either way the card counts as tapped, and the
      green light and screen come on and stay. Once a round:
      another tap does nothing more. › doesn't wait for it, and there's no parent setting (the step can just be
      left). No voice clip, so a self-hosted copy has it too. Left out: tapping off (the game has no ride: the next
      round is another stop, which the caught bus mostly doesn't serve), a fare or balance on the screen (a balance
      is a counter, calm rule 4; LED text in the tile would be under 2 px a dot), a declined card or low balance (fail
      states), holding or dragging the card. Real readers (Codex's research, 17 Dec): one per door by the city's
      policy (minibuses have only the front one), the front one by the driver; tap on and off on ordinary fare-paying
      Taipei city-bus services; one beep for an ordinary card (dated riders' accounts).
    - **Motion:** a tap during the child's own motions (the hand, the catch, the door, the fare card)
      finishes them at once, then acts. A bus driving isn't cut short, so the bus button's wait holds.
    - **Signs** (asked for the same day: "more monospace", and "try to even match what they look like in real life";
      drawn from photos of Taipei buses and LED stop boards): every sign is a dot-matrix LED from `led.js`, a 16-dot
      font drawn by hand for the app (bold digits in 8-dot cells; the 24 characters the signs use in 16-dot cells),
      never a font file. A bus shows its route big, the same bitmaps doubled with Scale2x: a numbered
      route in red, as on the electric 262's front sign, and a trunk line as its three-colour X emblem and its name
      in blue, as on 忠孝幹線's. The board has routes left-aligned and minutes or statuses right-aligned, in fixed
      columns at one dot size, each row in its colour (The board, above). The digits are no longer the number cards'
      glyph strokes (the first version's choice), and the signs no longer use the iPad's font.
    - **Layout:** the stop above, the road below, the hand (and the bus button or fare reader) beside them in landscape
      and under the road in portrait.
    - 600 was left out (六零零 or 六百 unsettled), as were routes that stop at none of the three.
  - Each activity, and the Home tile, shows only when its clips can play in the chosen language(s)
    (a self-hosted copy offers them once they're recorded, as the quiz does).
  - Later strands (patterns, length, five as two parts, a number path) wait until the child has tried
    these on the iPad.
- 中文 matching (asked for on 2026-12-16: match Chinese words spoken aloud to written ones, written words to
  visual mnemonics, and the spoken words to the mnemonics; plan Codex- and agy-critiqued, research by Codex):
  - **Where:** a button on the right of the 中文 picker's bar (a little 山 mountain) opens `#/match`, three game
    tiles, easiest first: hear → picture, character → picture, hear → character. Back returns to the 中文 page it
    came from, which rides in the address (`#/match/1`, `#/match/hear-pic/1`; page 0 is left out) so a reload or
    history visit keeps it. No Home tile (Home is full). The button, tiles and routes show only games that can
    play. A self-hosted copy offers a character once its name, its everyday word (木 日 月 口) and, in the spoken
    games, the game's question are recorded (the picture game's is the everyday one: without "哪一個是樹？" 木 sits
    out rather than be asked for as 木), and a game once two of those may share a round; a character with no such
    partner (日 with only 口 and 月 beside it) never comes up, as the answer or a choice. Every picker and the games
    menu keep 88 pt at the six iPad sizes and in Split View down to 320 px wide (the picker's columns were 86 px there until 2026-12-16; Codex's review). A smaller window, such as
    a Stage Manager one under about 400 px tall, still shrinks them (Codex measured 86 px at 900 × 390).
  - **The drawings** (`mnemonics.js`): 15 characters, each a flat picture in the glyph's own 1024 box whose parts
    follow its strokes (山's three uprights are peaks; 人's strokes a walker's legs; 木's trunk and roots; 一 二 三
    counting sticks; 鳥's four dots its toes, as in the early forms; 魚's its splash, never fire). Each must read
    as its meaning with the character hidden. The character is drawn over it from the same outline data, on a
    pale halo so it reads over the colours. Left out: 大 上 下 (relational: alone, the pictures read as "a
    person", "a balloon", "a spider"; both reviews), 小 目 手 耳 牛 馬 and 四–十 (no honest picture in the modern
    form; the research's ratings). 一 二 三 and 魚 鳥 羊 were kept over agy's doubts (the owner's choice, 2026-12-16,
    when he approved the drawings). Original drawings; the links are the characters' traditional origins.
  - **The games:** two choices (default) or three, a parent setting (three whenever three that may share a round
    exist; the dealer searches rather than take the first fit). Each character is the answer once per deck,
    never twice running, and the answer's place comes from shuffled runs of every place (with two, at most twice
    in a row). Never in one round: look-alikes (口 日, 日 月, 人 大, 一 二 三, 上 下, 木 水, 魚 鳥), pictures of the same
    thing (水 雨, 水 魚), and in the spoken games sound-alikes (雨 魚 differ only by tone; 山 三, as Taiwan Mandarin
    often says shān; 木 目). The question ("哪一個是山？") is said only after a tap (the game's tile, the speaker,
    ›). Any choice says its name (tinted while it speaks, as in the quiz); the right one fills in softly and
    stays so until ›; no mark on the others. › and leaving cut a name mid-way, its everyday word with it.
    - Hear → picture: the pictures with their characters drawn in. It asks for 木 日 月 口 by the word a toddler
      uses ("哪一個是樹？"; the research: a child who says 太陽 meets 日 through it).
    - Character → picture: the character above, a clue to look at (not a button; no question), and the pictures
      with their characters as the parent sets: Shown (default; a shape match), Faint or Hidden. The right
      picture's character darkens in. A parent shows the first round.
    - Hear → character: the characters alone; the right one's picture fades in around it (250 ms), so the picture
      follows the answer and is never the cue (the research on pictures blocking print).
  - **The everyday word:** 木 日 月 口 say their name, then the word a toddler uses ("木… 樹"), on every tap: a
    two-clip sequence (calm rule 3), approved by the owner on 2026-12-16.
  - **Voices:** 23 clips (15 questions, 4 in the everyday word, 4 everyday words) in all three 中文 packs. YunJhe
    has no lone 一 人 魚, so with YunJhe those answers come in HsiaoChen's voice.
  - Not built: two-character words and the family's own words (車, 媽媽: stroke data, clips and a drawing each),
    ancient forms (Academia Sinica's are CC0), drag-to-match, the drawings on the character cards.
- Shapes have no handwriting order (asked for on 2026-11-23: the diagonal and heart either way, the cross
  either line first, the star from any corner). In both tracing modes a shape's strokes go in any
  order and from either end, and a closed one starts wherever it's picked up (`free` in
  `app/js/trace/engine.js`). Numbers, letters and characters keep their stroke order; Easy lets each
  stroke go either way, Normal only forwards.
- Self-hosted copies play recorded voices only: a clip nobody has recorded plays nothing.
- Letters (asked for on 2026-11-27): lowercase on the same card (the tile shows "Aa"; a dotted A
  and a dotted a each open a trace), 4–5 picture words per letter (Z has 3: zombie was dropped as
  not calm), and a phonics quiz behind the card's ear button: "Which one starts with /b/?" with
  three pictures (`app/js/quiz.js`).
  - Exactly one picture fits: the others come from other letters' quiz words whose first phoneme
    differs from the sound's, by every name a child gives the picture (S rules out "star" too, T
    rules out 🎩 "top hat", Q's /kw/ rules out cat and kite). 🐰 rabbit isn't a quiz answer
    for R ("bunny"). X asks
    "Which one ends with /ks/?" (box, fox, socks, six), since toddler words don't start with it.
  - Short vowels for A E I O U. I and Q had too few pictures; on 2026-11-28 the owner asked for
    more rather than no quiz. I's quiz answers are 🦎 iguana (also "lizard") and a drawn igloo, the
    one common short-i picture (no emoji has one); ice cream, ice and island are long. 🐞 was
    "insect" until the owner said their child knows it as "ladybug": it moved to L (also "bug"). A
    drawn inchworm was passed over: it would read as W's 🪱 worm.
    Q's are ❓ question mark, 🫅 queen (also "king", "princess", "prince") and a drawn quilt (also
    "blanket"); the igloo is also "house". 🦆 "quack" and 🤫 "quiet" stay on the card ("duck",
    "shh"). These answers may be named another way, like 🐼 ("bear") or 🐞 ("bug") on other
    letters: the card shows the same pictures, and tapping one says its name (nothing plays it
    unasked, so a child who opens the quiz straight away may not have heard it). A picture is used
    once, and a 中文 card's emoji only with the same meaning (🐘 and 🐜 mean 大 and 小 there).
  - Calm rules: the question is said only after a tap (the ear button, the ‹ › arrows or the
    speaker), never on a direct load, reload or history visit. Any picture says its word; the
    right one fills in and then says the sound ("ball… b"), a word-then-sound sequence like
    counting's last tap. No mark and no other sound for the others, no score, no auto-advance.
  - A self-hosted copy offers a question only when its prompt, sound and three pictures are
    recorded; otherwise the card has no ear button, and a saved quiz address opens the card.
  - The card's big letter (asked for on 2026-12-09): a consonant's tap says its name, then its sound,
    "B… b" (21 letters, Y included; X is "X… ks"), using the quiz's sound clips. Vowels say only their
    name: their cards' pictures mix the short sound the clip makes with long ones (ice cream on I). A
    self-hosted copy adds the sound only when the name is recorded too. A finished trace still says just
    the name, once.
- Pencil line (asked for on 2026-12-10, to encourage the owner's child to press harder when tracing): a
  parent setting, Even (default: one 12 px line at any press), Gentle or Firm. With Gentle or Firm a
  Pencil's ink goes from 3 px at the lightest touch to 16 px at a pressure of 0.25 (Gentle) or 0.5 (Firm),
  like a crayon (`app/js/trace/ink.js`). Fingers always draw the even line. Trace progress doesn't
  depend on pressure unless a parent turns on Bold line only (below; at first passed over for calm rule
  6, and because a finger would still finish it). A Pencil event with no reading keeps the line's last width. The parent
  area shows how hard the last Pencil trace pressed (typical and firmest, in memory only), says when it
  had no readings, and says when every reading was the same (a Pencil that doesn't measure pressure).
  Draw already followed pressure (3 + 13 × pressure px) and is unchanged.
  - **Trace counts: Bold line only** (asked for the same day, after the session had passed it over; off
    by default): a Pencil sample counts toward the trace only from the bold line's pressure (0.25
    Gentle, 0.5 Firm; Even uses Gentle's), and stops counting below 80% of it, so a press hovering at
    the line doesn't flicker. The ink always appears, bold (16 px) exactly while it counts and 3–8 px
    below (`gateWidth`), so the line shows when it counts. A touch that lands light reaches the engine
    as a touch when it first presses hard enough (a press builds over its first readings, so a light
    landing that firms up in place still dabs a dot). After that a light stretch is `pointerSkip`, a
    move within the same touch that earns nothing and gives no allowance; a lift-and-new-touch there
    (the first design) gave a carried drag a fresh touch's rights, let a light glide onto a dot finish
    it, and could reset a loop (Codex's plan critique). A lift ends the trace at the last sample that
    counted (a lift has no reading). A sample with no reading keeps the state it had. The way into the
    first counting sample of a touch that landed light stays thin (it earned nothing), and the bold line
    starts with a dab there. A skip also ends a look-ahead grown by cutting a corner (Codex's code
    review: a firm move alongside the line, a light detour back onto it, and 4 px of press jumped the
    fill 200 px). A touch held across a rebuild is picked up with `pointerResume`, which never finishes
    a dot by being on it; before, a finger or Pencil held on i's dot through a rotation finished it.
    - What counts (measured on the vertical line): the engine's usual allowance (progress up to 1.5×
      the distance moved) forgives a light patch of a quarter of the line in the middle, in both modes;
      a patch of 40% stops the trace there. Starting light and pressing harder halfway earns nothing,
      like a finger landing mid-line: the trace starts at the start dot. Strict per-sample credit would
      need the engine to hold broken ranges; not done.
    - Fingers count as usual (they have no pressure), so a child can get round it with a finger; the
      owner can ask for that to change. A Pencil that doesn't measure pressure reports a steady 0.5 and
      always counts (Firm included); the parent readout says when every reading was the same.
- The parent area (UI pass asked for on 2026-12-10): cards by topic (Your child, Words to make, Tracing,
  Number play, Voices, 中文 matching, Puzzles, This copy of the app), two columns on a landscape iPad and one in portrait, Last one
  first, and a header with Done that stays at the top. Each note sits under the setting it explains.
- The child's name (asked for on 2026-12-09; the owner's child recognises his name and knows letter names):
  - **Setting it:** a text field in the parent area. Only A–Z and a–z are kept, as typed (Sam or SAM), up
    to 12 (`app/js/name.js`). It's kept in the settings (localStorage), so it stays on the iPad and the name
    itself is never sent anywhere. Like all of this app's storage it's readable by other pages of the same
    web address, and a Safari tab and the Home Screen app each keep their own. Before the offline copy is
    saved, a tapped letter's clip comes from the site, as every clip does.
  - **Where it's used:** it's the first entry in Words to make (below), made like any word. From 9 to 13
    Dec it also had its own Home tile and screen (`#/name`: a block per letter, a tap saying that letter's
    name). On 13 Dec the owner found that "too simple" (the child already read his name and knew his
    letters; the tile's real result was that he asked to make "Mommy"), and it was removed: `#/name` now
    goes to `#/make/name`, or Home with no name. While the name is the only entry, the Words tile shows it
    in the glyphs' strokes (never a font; 8 letters or more take two lines), so it stays on Home.
- Words to make (asked for on 2026-12-11: seeing his name tile, the owner's child wanted to make "Mommy";
  the owner asked for a general way for parents to put words in and for the child to build them):
  - **Adding them:** a card in the parent area. Up to 11 words (with the name, one picker page of 12), A–Z
    and a–z as typed, up to 10 letters (room under calm rule 5 for a say-the-word button later). A word is
    saved when its field is committed (Enter or leaving it), not per keystroke; clearing a field and leaving
    restores the saved spelling; a failed save says so, and Done waits for pending saves. Each word can
    have a picture from the iPad's Photos, shrunk and re-encoded like a puzzle photo (no EXIF or location)
    and stored with the word; it doesn't become a puzzle. Like the photos, words stay on the iPad (their own
    database, Layout), never uploaded or in a release, and a Safari tab and the Home Screen app keep
    separate copies.
  - **Home:** a last tile, shown once there's a name or a word: the name drawn on it while the name is the
    only entry (the words read at launch, up to 1.5 s, none added, and no other window's change unread),
    else letter blocks. Home has up to 8 tiles; in a narrow window (Split View, down to 320 px) they keep
    88 pt and "ABC" and 中文 shrink with them. With one entry it opens that entry (once the list is current);
    with more, a picker (`#/words`): the child's name first, then the words in the order added,
    each drawn in the glyphs' strokes with its picture under it, unless "Pictures on word tiles" is set to
    Hide (for once the child reads them; the picture still shows while making the word). A tile tap says
    nothing. An ear button opens Find the word when the parent enables it (below).
  - **Making a word** (`#/make/<id>`, `#/make/name`): its picture at the top, if any; the word's places,
    each letter faint by default; its letters loose below in a mixed-up order (never the word's own, unless all its
    letters are the same) and never within snapping distance of a matching place. Square blocks of 88 to
    184 px in balanced rows, 16 px in from the play area's edge where that fits (`makeLayout`).
    - A tap on a letter, loose or placed, says its name; a drag says nothing. A letter dropped within half
      its side (at least 56 px) of an empty place with the same letter, in the same case, glides in (200 ms)
      with the puzzle's click (the same parent switch) and stays; repeated letters fit either place.
      Anywhere else it stays where dropped, inside the play area. No wrong sound and no mark. A word's loose
      letters are one activity (calm rule 5), like a puzzle's pieces.
    - When the last letter lands, the made word fills in softly and the iPad says it once in its
      own voice (below). Start over appears after the first move. With Last one, a finished word is still
      said, and leaves only the moon.
    - **The iPad's voice** (asked for on 2026-12-12, "for now", over pre-made clips of set words, which
      couldn't include the name or a newly typed word, and before recording the family's own voice): no clip
      can say a word typed on the iPad, so the browser's speech synthesis says it. The voice is the best
      English one the browser marks as on the device (Premium, then Enhanced, en-US first; `speak.js`), never
      Apple's novelty or Eloquence voices, and never a remote one, which would send the word (or the name)
      away and need the network. With none, the word isn't said and there's no speaker. It takes its turn
      like a clip: a letter tap cuts it, and leaving, Start over and going to the background stop it. It
      starts only inside the child's lift or click, as iPadOS requires (Codex's plan critique: no timer, no
      priming). A speaker beside Start over says the word while there is room under the 12-choice limit
      (the picture can be just 35 px tall in Split View). The parent area names the voice in use and where to download
      a better one.
    - **Letters to place** (a parent setting): All (default) or First letter, the rest already in place.
      The parent's choices must fit at 88 px both ways up, spares and model included; where they don't,
      `makeFit` cuts them back in this order: All becomes First letter, the spares go, the model goes with
      the spares kept (faint letters instead), then both. So turning never changes them. In Split View
      (459 × 752, the bar on two rows with Back and the speaker) a 10-letter word with a picture, the model
      and two spares gets First letter, two spares and faint letters (before 2026-12-12 it kept the model
      and needed scrolling, Codex's review). A turn keeps placed letters placed. It re-deals the loose
      letters if none has been moved yet, or if any would fall outside the new space or overlap another;
      otherwise they keep their places. A window too small even for First letter alone (a narrower Split
      View) scrolls rather than shrink the blocks under 88 px.
    - **The word** (asked for on 2026-12-12 with spares and Find, "Also yes do phase 3"; defaults keep the
      first version) offers Faint in place (default), Shown above (a full-ink model between the picture and
      the empty boxes, broken into lines exactly as the places are, and as large as the room left over allows,
      up to about half a block tall; the blocks are sized first), or Not shown (the picture and speaker give
      the clue). When neither a readable picture nor the speaker is available, Not shown restores the faint
      letters. Where the speaker was the only cue (no decoded picture), a speaker tap the synthesizer reports
      it couldn't say brings them back too, until the next deal (a word cut short by the next sound doesn't
      count). A picture finishing its load or failing, a changed voice list or returning from the
      background can change the cue in place. First letter keeps its other letters in full ink.
    - **Spare letters** adds none (default), one or two to the tray, up to 12 loose letters altogether.
      Spares come from outside the word, ignoring case, and are lowercase unless the word is all capitals.
      They drag and say their names like other letters and stay loose at the finish. One left lying on the
      word's letters glides back to a free tray slot as the word finishes (or when dropped there after),
      so the made word shows whole and every block can still be tapped; one held by another finger then is
      drawn under the word. At 12 letters,
      even First uses only the name's letters, since all 12 places become tappable. Each placed letter is
      a choice (a tap says its name) and the loose letters one, so a word of 11 or 12 letters (11 with
      spares) has no speaker, decided once per word so it never comes or goes mid-game; its finishing drop
      still says the word. During Last one
      every tile stops responding then, including a spare held by another finger. Start over reads the
      making settings again and deals fresh letters.
  - **Find the word** (`#/find`, "Where's Mommy?") is off by default. Choose Two words or Three words in the parent card.
    The picker shows an ear when an on-device English voice and two different spellings are available,
    the child's name counting. Capitals and lowercase count as the same spelling. A full 12-tile picker
    has no room for the ear. The ear's click asks “Where's Mommy?” and carries its round through navigation.
    Two or three words appear in glyph strokes, without pictures, their letters all one size (fitting each
    word to its own tile drew a short word bigger than a long one). Each tap says the touched word.
    The requested word fills softly and stays filled. The speaker repeats the question and › deals and asks
    another. Each spelling is asked once per deck, with no immediate repeat across decks. If another
    window changes a word in the round, the next answer, speaker or › tap asks a fresh round, or leaves
    for the picker (Home if empty) if Find is unavailable. Until a reread started after that window's
    latest change succeeds (`wordsFresh` in `words.js`), taps say and mark nothing; a reread that fails
    or times out (3 s) leaves it so, and the next tap or the app's return to the screen tries again
    (`refreshWords`). Opening the address, reloading and history visits deal silently. On a cold load
    iPadOS can list no voices at first: Find then waits up to 1.5 s (Home and Back there, the speaker's
    and ›'s room kept) and deals silently when a voice comes or is listed by then, else goes to the
    picker, unless the child has already left. With Last one, the moon ends the activity and cuts speech.
  - **Addresses:** a word address waits for the words database before deciding (boot waits up to 1.5 s, as
    for photos; then Home and a Retry). A word that's gone goes silently (the address replaced) to the
    picker if entries remain, else Home, as does `#/make/name` with no name.
  - Not built: recording the family's own word audio, built-in words to make, or Chinese words
    (their characters' stroke data isn't vendored). Free spelling from a whole alphabet was set aside:
    26 letters break calm rule 5.
- Last one (asked for on 2026-12-01: the owner's child gets angry when the iPad is taken away). The
  basis is one diary study (Hiniker et al., CHI 2016; parent-rated): endings went easier as a routine
  and when the technology ended things rather than a parent.
  - **Setting it, in the middle of something** (asked for on 2026-12-28, "to give [him] a chance to finish what
    he's doing and prepare him to come to a stop"; until then the parent had to take him Home first): a parent holds
    any screen's Home button for 3 seconds. The button turns into the moon, the whole button and not only the icon under
    the finger, and nothing else changes: the puzzle, trace, word or round goes on, and is his last.
    - A press of 1.5 seconds or more that falls short does nothing on lifting. Otherwise a parent letting go at 2.8 s
      would go Home and lose what he was doing (Codex's plan critique). A shorter press is his tap and goes Home. The
      lift after a full hold isn't a tap on the moon.
    - It is one way: holding the moon doesn't bring the house back. The parent turns it off as below.
    - Something already finished when the moon comes (during the hold included) keeps Back and Start over, for one
      more or the moon, as he likes.
    - It counts a touch the palm guard takes for a resting hand (the gear's hold doesn't): while he uses the Pencil,
      that is every touch, the parent's finger too. So his other hand, still on Home for 3 seconds, would set it.
    - Bus stop's hand can be waved while a parent's finger is on Home (it otherwise takes one finger at a time).
  - **Setting it, for one more thing of his choice:** a button at the top of the parent area, which goes straight back
    to Home for the child to pick.
  - **The moon:** from that hold, or from the child's tap on a Home tile, every Home button is a moon. A finished puzzle,
    trace or made word hides its other buttons (Back, Start over), so the moon is all that's left. Nothing else
    finishes here (counting, the quiz, Bear's bowl, dots, the pond, Which has more?, Bus stop, 中文 matching, drawing,
    Find the word): the moon is their end.
  - **Goodnight:** the moon shows a still crescent on the paper, with no sound and nothing to tap.
    Nothing moves on by itself: the child taps the tile and the moon. Only the parent hold leaves it
    (opening the parent area turns Last one off), or closing the app.
  - **State:** in sessionStorage (memory where storage throws, which a reload then loses). It changes
    only on those holds and taps, never on a route, so history, a reload or a screen's own redirect can't start
    or end it. While it's on, Home's corner tag adds "· last one".
  - No voice yet: there's no "bye bye" clip.

## Voices (2026-11-22/23)

- Azure Speech, generated ahead of time: one shipped file for each clip a voice pack includes. Microsoft grants use of prebuilt-voice output to paid-tier
  (S0) customers only, so the shipped files come from an S0 resource. A free (F0) resource is for
  listening samples. The voices are disclosed as computer-generated (parent area, README, CREDITS).
- **Standard neural voices** repeat their audio closely, not byte for byte: same length, correlation
  0.9998 to 1.0000 in the 2026-11-22 measurement. Approve the F0 files people heard, then regenerate on S0
  and run `scripts/carry_approvals.py`, which moves each approval to the S0 file if it matches the heard
  one (length within 5 ms, correlation at least 0.999, level within 0.5 dB; 29 of Andrew's 39 carried
  clips and one of YunJhe's 38 had recorded correlations below 0.9998).
  On 2026-11-23 this carried all of Jenny, HsiaoChen and YunJhe, and 71 of Guy's 72. Only 39 of
  Andrew's 72 carried. S0 itself repeated exactly (three regenerations identical), but 33 Andrew clips
  differ from the F0 files heard the day before: same length, correlation 0.83 to 0.999, level within
  4 dB. Guy's "nose" was 21 ms longer. Clips that don't carry need listening (`--direct`).
- **New clips go straight to S0:** generate them on S0 (`--only`), listen to those exact files, and
  approve them with `--direct`. The 2026-11-29 number clips were made for the default voices only
  (Jenny and HsiaoChen, the owner's choice): the other four packs list them as `skip` in
  `recipes.json`, so they play in the default voice. They were released unheard, also the owner's
  choice that day (`--direct … --unheard`: each note says "approved unheard", and README and
  CREDITS say so). Which has more?'s 12 clips (2026-12-10) and 21–40's 120 (2026-12-11; approved after the owner's listening page, `--direct`) are default-voice only the same way. On 2026-12-12, after the owner heard the 中文 voice switch to
  HsiaoChen at 11, all 131 of these 中文 clips (11–40 and Number play) were made in YunJhe and Yunfan
  HD too (one take each; their skips removed; approved after the owner's listening page, `--direct`):
  only Guy and Andrew still skip them. Bus stop's 46 (2026-12-16) are in Jenny and every 中文 voice, one take each (approved
  after the owner's listening page, `--direct`); Guy and Andrew skip them, and Jenny says 忠孝 and 敦化 by IPA (the `phonemes` recipe). The 30 of 2026-12-17 (the third stop, 630 and
  262區) are made the same way, one take each, approved after the owner's listening pages (`--direct`; 262區's 6 on
  a page of their own); a Whisper transcript of each matched its text (after 711 was swapped
  for 675, Bus stop). 中文 matching's 23 (2026-12-16) are in the three
  中文 voices only, one take each (approved after the owner's listening page, `--direct`). The 69 clips added on 2026-11-23 (counting phrases, balloon, ice
  cream, in all six packs) were approved by a listen to their S0 files, one take each. `check_tones.py` judges single
  syllables only, so none of Yunfan HD's multi-syllable clips was screened by pitch: these phrases,
  and the first release's 8 multi-syllable shape names such as 圓形 (their `selection` notes said
  the check "passed" because it skipped them; corrected 2026-11-27).
- **HD voices** (`…:DragonHDLatestNeural`) give a different take every request, sometimes with the
  wrong tone. Make several takes, keep the one `scripts/check_tones.py` passes, and approve the S0
  files themselves.
- **Taiwan Mandarin men's voices** are weak on lone syllables.
  - The cause: a lone syllable gets sentence-final intonation, so first tones fall and second tones go
    flat.
  - YunJhe (`zh-TW-YunJheNeural`, Azure's only zh-TW male voice) failed 13 of 33 by pitch.
  - What fixed most: a carrier word (say the syllable first in a two-character word, then cut it
    out), or an SSML pitch contour (十).
  - Phonetic markup, stand-in characters and slower or stretched versions didn't help.
  - No version of 一 魚 人 passed the listen (the first cuts sounded clipped; three gentler variants
    and five other carrier words each were still not good), so YunJhe skips them and they play in
    HsiaoChen's voice.
  - Also tried and dropped: four Azure multilingual voices and PrimeTTS (an open model; it clips lone
    syllables).
  - Yunfan HD (`zh-CN-Yunfan:DragonHDLatestNeural` speaking zh-TW) passed 7 of 8 by pitch, but its
    takes vary (above).

## Known limits (accepted)

- Apple Pencil palm rejection (`app/js/pen.js`) works by timing, because Safari gives a page no contact
  size. A touch is taken to be the child's hand if the Pencil is down, hovering, or was seen in the last 1.5 s,
  and a touch already down becomes a hand when the Pencil lands. Its mark is then removed, the trace
  follows the Pencil, and a tap or a parent-gear hold it makes does nothing (an exception to "ink
  always appears").
  - A hand that lands before the Pencil counts as a finger until the Pencil lands: its mark goes then,
    but trace progress it made stays (it could even finish a trace). One that touches and lifts first
    stays too.
  - A Draw stroke held across a rotation isn't removed if the Pencil lands afterwards.
  - A finger used within 1.5 s of putting the Pencil down does nothing.
  - Tested in Chromium with emulated pen and touch input, not yet on the iPad.

- Last one's hold on Home is tested in Chromium with emulated touch, mouse and Pencil, not on the iPad. Unknown
  there: whether a long press makes a click (handled either way), and whether his taps on ordinary buttons register
  while a parent's finger is down on Home.
- Tracing is tested (`app/js/trace/glyphs.test.js`) at four iPad sizes with finger samples up to
  64 px apart. At 96 px apart, a swipe of about 5,000 px/s that is nothing like tracing, sharp
  shapes (star, 3, 9, B, W) can stall, because a chord cutting a sharp tip moves more than 105° off
  the stroke.
- The Pencil line's pressures (0.25 and 0.5 for a full line) are guesses, untried on the iPad: tested in
  Chromium with emulated Pencil pressure. The parent area's readout is there to tune them.
- Bus stop's LED characters (the trunk lines' names, the board's statuses and its bus icon) were drawn by Claude and
  judged from screenshots against photos, not yet by the owner on the iPad. Their drawing cost there is unmeasured
  (a trunk line's bus is about 1,450 dots, parsed once per route and copied after; the stop is redrawn as each bus
  comes). The boards (A seven rows, B nine, C eight) measured by the tallest row's box in seven sizes on 2026-12-27, once the
  card had gone: 19–37 px full screen and 11–15 px in Split View (320 to 459 px wide); every row stays inside its panel. The fare reader's beep is tested only for starting, in Chromium (the test counts beep
  starts); its pitch and loudness are guesses, and a tap made as the iPad's sound is still waking (the 300 ms wait) has no test.
- 中文 matching's drawings were judged from screenshots by Claude, two reviewing models and the owner, not yet by a
  child: whether each reads as its meaning to a 3-year-old is untested.
- A made word's iPad voice is tested in Chromium with a stand-in for speech synthesis, not on the iPad: how
  it sounds, which voices a Home Screen app is offered, and whether speech and the app's Web Audio clips
  and click cut each other off there need a check on the iPad (Safari and the Home Screen app, after
  going to the background, then a letter tap and a landing click).
- If a release handover takes over 4 s and a lesson is opened meanwhile, that lesson keeps its old
  code. A clip it hasn't loaded yet may come from the new release (the newer recording of the same
  word, or silence). It reloads cleanly on the next visit to Home.
- Safari tabs and the Home Screen app keep separate storage. Only the Home Screen app's ✓ counts;
  a browser tab's tag says "(browser tab)". Puzzle photos are in that storage too, so they must be
  added in the Home Screen app, and iOS may still clear them when the iPad is short of space
  (`navigator.storage.persist()` is asked for, not relied on).
- The update hand-over assumes one window (the Home Screen app). With two Safari tabs, a lesson in one
  can keep old code after Home in the other takes over. Likewise a words picker opened in one tab just as
  the other adds a word shows the list it had until it's opened again (Home and Find wait for the reread).
- The release gate trusts the tier that the credentials file declares (`AZURE_SPEECH_TIER`);
  checking it would need Azure's management API. `check_tones.py` doesn't confirm that a reference
  folder is the same voice: it screens, and a listen decides.

## Commands

```sh
uv run toddler-ipad            # serves on $PORT (8019, from .envrc); set TODDLER_APP_DIR=app for dev
uv run pytest                  # server, catalog, and Playwright e2e (Chromium, iPad viewport): about
    # 1.5 min, in parallel (pytest-xdist, a worker per core up to 8); `-n 0` runs serially (about 9 min)
node --test 'app/js/**/*.test.js'   # unit tests (tracing engine and paths, pen, settings, picker pages, quiz, jigsaw, Last one, name, words to make, Bus stop, 中文 matching),
    # plus every traceable glyph traced 3 ways
scripts/deploy.sh              # tests, then snapshot and switch the self-hosted server (scripts/rollback.sh undoes)
uv run toddler-ipad-build site --voices voices [--preview]   # the static site for GitHub Pages
uv run --group voices python scripts/generate_voices.py voices/en-guy --env-file <azure env>
    # one pack: language and voice come from its pack.json; its recipes.json applies. The env file holds
    # AZURE_SPEECH_KEY, AZURE_SPEECH_REGION and AZURE_SPEECH_TIER (S0 for files that ship, F0 for samples)
uv run --group voices python scripts/check_tones.py voices/zh-yunjhe --male   # Mandarin tones by pitch
uv run --group voices python scripts/carry_approvals.py voices/en-guy        # after an S0 regeneration
    # reads the immutable heard approvals in voices-heard/<pack>/approved.json; refuses HD voices.
    # --direct <ids> approves the current files after a listen; --unheard marks them approved without one
scripts/privacy_check.sh [HEAD [site]]   # before any push: private patterns, data files, credentials,
    # and picture files other than the three app icons (common photo, raw and image formats, by name or
    # first bytes), so no family photo goes out
    # audio must be an approved S0 pack clip (audio-only MP4); only its tags are text-scanned (needs rg, ffprobe)
```

The hosted build fails unless every clip in each pack matches that pack's `approved.json`. `--preview`
skips that check and adds `voices.html` (every pack, every clip, with its hash), for review only. The
Pages workflow also runs the release gate (`TODDLER_RELEASE=1`): every shipped clip must be approved and
come from the paid tier. It runs pytest as four parallel jobs, the kth taking every fourth test from the kth
in collection order (`PYTEST_SHARD=k/4`, `tests/conftest.py`), beside a job that runs the unit tests and
builds the site; it deploys once all five pass (asked for on 2026-12-16: one job took about 6.5 min from push
to live).

Playwright is pinned to 1.63.0, whose Chromium build is 1243.

## Deploy (self-hosted)

- `deploy/toddler-ipad.service` is a systemd user unit that runs the server on 127.0.0.1:8019. The
  origin allowed to write (the recorder's page address) comes from `~/.config/toddler-ipad/env`
  (`TODDLER_ORIGINS=https://<host>:8019`).
- **Keep the server private.** Its reads (`/api/clips`, `/audio/…`, `/api/takes/…`) are
  unauthenticated, and `TODDLER_ORIGINS` only stops other websites' pages from writing. Run it behind
  localhost or a private network such as a tailnet (`tailscale serve`, never `funnel`).
- **It runs from a whole-version snapshot, never the working tree.**
  - `scripts/deploy.sh` runs the tests (with `TODDLER_REQUIRE_ALL=1`), then copies the publishable
    tree (`git ls-files -co --exclude-standard`, minus `data/`, `live/`, the private files and the hosted `voices/`) into
    `live/<UTC stamp>/`.
  - It points `live/current` at the new snapshot, restarts the unit, and checks that the served
    release id matches the snapshot's.
  - The unit's WorkingDirectory is `live/current`. Server code, worker template and app always change
    together. A deploy copies the working tree as it stands; later edits reach the iPad only with the
    next deploy.
  - `scripts/rollback.sh` switches back to `live/previous` the same way. If the release check fails
    after a switch, the new snapshot stays selected; `scripts/rollback.sh` returns to the one before.
  - Recordings stay in the repo's `data/` (`TODDLER_DATA_DIR`), outside every snapshot.
  - The Python environment is the shared `live/.venv`.
  - Deploy keeps the three newest snapshots plus the current and previous ones.
- The iPad picks up any change (code, content or a kept recording) the next time it opens the app
  online. The update installs in the background (files it already has, by hash, are copied rather
  than downloaded; the rest come six at a time) and switches over on the Home screen. The corner tag
  on Home shows the release, a ✓ once that copy works offline (kept if a later update fails), and "!"
  if, before then, the last attempt failed and nothing is downloading (the parent screen says the check
  failed, or that there's no connection).

## How Claude and Codex share the work

Claude orchestrates and owns anything that needs looking: wireframes, screenshots, the glyph contact
sheet, interaction feel, and checks against the calm rules. Codex drafts self-contained parts and
reviews every non-mechanical diff. Codex runs
`codex exec -C <tree> -s workspace-write -o <scratch>/<name>.md - < <scratch>/<name>-brief.md`. There is
one writer per tree. A concurrent Codex job writes into its own copy of the tree, and Claude reviews
and copies its files back. Codex's sandbox has no network, so its copy gets `uv sync` beforehand and
it runs `uv run --frozen --offline …`.
