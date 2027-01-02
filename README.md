# Klee

Klee by motley (called Serendipity until 3.106.2).

A quick-capture notes app (a Google Keep replacement) that saves every note as a Markdown file in the user's own
Google Drive › Klee (made on first sign-in; a folder made earlier as Serendipity stays as it is). Installable on phone, tablet and laptop; works offline.
It asks Google only for the files it makes (`drive.file`), never the rest of Drive.

- Opens on the notes grid. The grid shows first and the page pictures of drawings fill in a moment later, those near the screen first (3.78). Folders (nested, real Drive folders inside Notes) and labels. Opening a folder shows the folders inside it above its notes (3.46); tap one to open it. The drawer's Recent row (3.61) lists the notes you opened or edited last (and the folders you were in, kept on this device). A New folder tile is always in that row, even in a folder with none yet (3.54.1).
- Each note is an endless page: pinch to zoom, two fingers to move, twist to turn (snaps straight; the compass
  straightens it), two-finger tap to undo, three-finger tap to redo (a quick tap with all fingers down together; not after a pinch or move, nor next to a pen stroke); Fit everything, Zoom into an area, zoom to a
  lasso selection, and a map (3.82: the Map button, bottom right).
  The map is small and live: its frame is the screen, drag it and the page follows; a tap goes there with the zoom kept; pinch,
  two fingers or the wheel zoom and move the map; drag it by its name, pull its top left corner to resize; its place and size
  are kept per kind of screen (`PREF.mapBox`). Full screen it shows headings and a row of headings and artboards to jump to. Mouse wheel moves, Ctrl + wheel zooms.
  (3.99, #343) How it is used, by a button in its top bar (or a row under it, Settings › Look): Look first (a tap or a pull moves
  only the frame and the page waits; a tap on the frame goes there), Drag (only pulling the frame), Tap (only tapping; a pull moves
  the map) or Both, as before. The small map in Nest follows it too. Kept on the device (`PREF.mapUse`).
- Tools: the Hand only moves the page (double tap a thing to pick it with Select; triple tap to type there), Text
  types (tap text to type in it, double-tap empty space for new text). Two fingers move, zoom and turn with every tool. On a phone, a one-finger swipe that starts at the very left or right edge is left to Android's back gesture and doesn't move the page (3.54.1).
  Typing carries on after coming back from another app.
- Voice notes (3.53, reworked in 3.54): talk while walking, in Hinglish; each spurt of thought becomes a card in Roman letters.
  Start from + › Voice note on the notes screen (3.54.1: + opens Voice note and Text note, like Keep; a new note in the main folder, highlighted on the grid until opened) or Voice
  among the tools (in the Talk workspace and All tools). 3.57: the Voice tool's choices are in its own card beside it, like
  Text and Colours: Add to a card (tap a card; the recording goes on in it, and typing into it still works), Tap a spot (a
  new card where you tap) and ? (how it works); with a card picked or being typed in, tapping Voice records into it at once.
  (3.56's Empty part is gone; + › Voice note still makes a new note.)
  The note is kept from the first moment: a "Listening…" card is filled by the first words (if nothing is heard, a new note
  says so and an existing note gets the card taken away again). Each pause sends what was said since the last one to the
  engine chosen in Settings › Voice notes: Gemini (key from Google AI Studio; free tier, Google may use the audio; asked to
  answer without thinking first: `thinkingLevel` minimal for Gemini 3 and later, `thinkingBudget` for 2.5; Flash or
  Flash-Lite or a model you name), Groq Whisper (free tier; `language=hi`, Whisper large v3 by default or turbo), Phone speech
  (Chrome's own, no key; 3.57: the recording next to it is kept in one of three ways, tried in order: plain mic alongside
  (the recogniser opens the microphone itself and the app records from its own stream with echo cancellation, noise
  suppression and gain control off), one shared stream (`start(track)`, Chrome 135 and later), words only (no ▶). The app
  reads the level of its own stream: if it hears speech for a while but no words come for about 6 s ("no speech" counted
  too), or words come while its own stream stays silent, it moves to the next way and says so on the bar. The way that
  wrote words is remembered on the device and tried first; Settings › Voice notes shows it and can fix one; started again after each phrase on Android, stopped with a plain-words reason and an offer of another engine when it can't listen) or
  Sarvam (paid, ₹30 an hour). Gemini pieces end after about 0.9 s of quiet, Groq and Sarvam after about 1.4 s (more context
  each), all at 25 s at most; up to three are sent at once and written in the order they were said, each try with a 45 s time
  limit. Any Devanagari is turned into Roman letters on the device. Keys and usage counts (time today and this month per
  engine, money for Sarvam, free audio left for Groq) stay on the device. Settings › Voice notes is in sections like the main
  Settings (Engine and keys · Usage and what to keep in mind · Cards · While walking · Recording), ◉/○ choices, saved as you
  choose. Cards stack in columns (so many per column, then the next); 3.56: one recording writes into one card, and "agla point"
  or New card starts the next (a pause starts one only if chosen in Settings › Voice notes › Cards; never by default),
  "naya column" a new column, "new recording" a new recording, "connect to <words>" joins the card to the earlier card those
  words match (a connector, the card moved beside it, or both), "recording band karo" ends it. While recording, a bar sits at
  the bottom of the page in the app's own look (timer, state, the engine with its usage and what to keep in mind, Pause,
  New card, New column, New recording, Pocket lock, Finish) and the cards appear on the page as you speak; Big buttons makes
  it large for walking (Pause/Continue, New card, Finish, Pocket lock; by default on a phone). Hide it, or leave the note,
  and a pill at the top shows the time (tap it to come back). The screen stays on (a browser stops the microphone when the
  screen locks); lowering the phone pauses and raising it listens for "continue"; a buzz every few minutes, a pause after
  silence, an end after 20 minutes paused and a notice on the next open keep a recording from being left on. Finish sends the
  piece being spoken and waits for every piece and for the recording to reach Drive. One recording per voice note goes to
  Drive › Attachments (Opus, about 16 kbps, about 7 MB an hour; not kept on the phone once copied); each card keeps its part
  (`au` in the box marker: file, start, end) and ▶ on the card plays it (the one player; 3.53 also put a player above the
  column). 3.56: ▶ opens a small player under the card: pause/play, a slider over just that card's part, the time, ×.
  3.71: Settings › Voice notes › Recording › **Delete recordings from Drive after** Never (default), 30 days, 90 days or
  1 year: the recordings made on this device since 3.71 (listed in its storage, `qn-recs`: name and when) go once a day,
  when signed in and online, to Drive's trash (restorable there for 30 days); the words stay, ▶ no longer plays. Sound
  files added to a page are never listed, so never deleted.
  3.58: a card keeps every recording it is given (added to by voice, a clip transcribed into it, or cards combined): `au`
  is still its first part, so older versions keep that one, and any more parts go in `au2` (a list of { f, s, e }; versions
  before 3.58 drop it when they re-save the note, keeping the first part and the text). ▶ plays the parts one after another,
  with one slider over all of them and "1/2" beside the time. Several cards picked with Select: Copy text (their words as
  one piece, in reading order: columns left to right, each top to bottom) and Combine (one card with all their text and
  recording parts in that order, beside them keeping them, or in their place removing them; their connectors move to it;
  one undo step). Collect (3.59): while typing in a card, pick words and tap ＋ Collect (formatting bar, or the Text card);
  repeat in other cards, even other notes; a bar at the bottom counts them (↶ takes the last out, × clears) and Make card
  puts them in collecting order into one new card beside their cards, each followed by a link back to its card
  (`qn://note/<id>#x,y,w,h&c=<card id>`, an ordinary link in the text: nothing new is saved; tapping it brings the card
  to the middle of the screen with a flash, or opens the other note there; versions before 3.59 go to where the card was).
- **Linked duplicates** (3.101, #362): Linked duplicate stands beside Duplicate (the row of a picked thing, a picked text's or paper's •••, a card's
  row and ••• in Nest; the Artboard bar's Duplicate asks), or Duplicate asks Plain or Linked (Settings › Look). Texts, paper and voice cards: every
  copy is a box of its own with the same mark `ld`, and has the same words (`md`, `ta`, `tb`, `hr`, `au`, `au2`); place, size, colour and kind are its
  own. Each copy keeps its words whole in the file. Pictures, videos and links: the same mark on the item; Replace in one replaces it in all. Lines,
  shapes and Text art: the copy is an item `mk: "note"` with the link `qn://note/<this note>#x,y,w,h&d=<mark>`, drawn live from the lines that have
  the mark in `ld`; when the original is deleted, or on Unlink, it becomes the drawing itself. An artboard's linked duplicate is a new artboard with
  linked duplicates of what is on it (cards added later aren't copied). A mark shows in how many places it is (always, or when picked): a tap lists
  them, with Go there, Unlink this one, Pick all. Emptying a plain text takes only that copy away; emptying paper empties the others.
  On two devices each copy is combined as any box; a copy made on one while the words changed on the other takes the changed words (`merge.js`
  `mergeLinked`). 3.100 and older show everything, but drop the mark of all texts and paper in a note they save, so those copies are then plain.
  Undo keeps a card's recording parts; Finish sends the recording to Drive only after the last words are
  written, so their card plays its part too.
  Transcribe (3.57, Talk and All tools): a sound clip already on the page (Add › Files) is written as cards, beside the
  clip or into a card you tap, with Gemini, Groq or Sarvam: the clip is cut at its pauses and sent piece by piece, the
  words go through the same spoken commands, and each card gets `au` pointing at the clip, so ▶ plays its part (no new
  saved field). Phone speech can only listen live: the clip is played into it at normal speed where the phone accepts a
  track that isn't the microphone; otherwise the app says so. Versions before 3.53 drop `au` when they re-save a note (the cards and text stay).
- **Present** (3.106): the note as slides, full screen, from the zoom menu, the note's menu or an artboard's bar; it starts at the card in hand, the
  artboard picked or what is in the middle of the screen. Read from Nest's tree: every card at the top of the note is a slide (spaces are not; loose
  drawings only when there is nothing else), what hangs under a card of a slide, or an artboard lying on it, is a slide under that card. The view moves
  over the page itself; what hasn't come yet is hidden by a style sheet, nothing in the note changes. Tap or swipe, hold for a pointer, the pencil or the
  S Pen draws until the next slide. Notes for a slide are the field `sn` on the artboard's entry (older versions keep it; written on two devices, the
  newer one stays). All slides, a PDF (a picture for each slide, written in `prPdf`), New slide with six layouts (640 by 360, ordinary artboards), on a
  computer a second window that shows a copy of each slide. Four ways with two choices each (`PREF.present` move, step, under, see; also in Settings ›
  Look). Not there: playing sounds and videos on a slide. Code: `canvas.js` `self.present`, `app.js` "Present".
- **Bring in** (3.107): on the card in hand in Nest, under a group, in the row of a picked thing and in an artboard's bar. It offers single cards of
  other notes that share words with the group; a word or a faint idea typed brings cards with it (one word is enough, rare words count more; forms,
  beginnings and small mistakes too). + brings one in as a live card (`PREF.bring.as`), Enter keeps what was typed as a card. It finds words, not meaning.
  Ways (`PREF.bring`, Settings › Look): `at` on a new card or in a sheet, `gw` the group's words quiet or shown, `to` the group or the space first. No new field
  in the note file. Code: `search.js` "Bring in" (`ready` counts all notes in small pieces, `cards`, `groupWords`), `canvas.js` "Bring in" (`bi…`), `app.js` `bringParts`.
- **Sparks** (3.108): at a pause (20 s without a touch, never while typing, moving, recording, in View only or Present) one card of another note shows
  faintly at the end of the group in hand in Nest. Close (shares two words or more with the group), sideways (one word, sooner from another folder or
  time) or far (none, with a "What if" question); it compares words, not meaning. + or a pull up keeps it as a live card, ‹ › or a swipe go through
  others, × keeps it away for 180 days (one only seen: 14 days), a tap elsewhere fades it. It lies over, so nothing moves; where it would cover the
  group being read only a star shows. On the page: the star in the row of a picked thing; by itself there only if switched on. Ways (`PREF.spark`,
  Settings › Look): `when`, `show`, `keep`, `dial`, `page`, `out` (folders, with what is in them), `outl` (labels). What was offered is on the device
  (`qn-sparks`). No new field in the note file. Code: `search.js` `spark`, `app.js` `spk…`, `canvas.js` "Sparks" (`sk…`).
- **Questions** (3.109): Ask on the card in hand, under a group, about picked words (the row of picked words, the small text menu) or from the row of a
  picked thing on the page. Questions from different angles are offered (`QNAsk.Q`, and his own), or one is typed; it becomes a card with a lock that
  stays open until a card is under it. Write and Find answer it in the place of Bring in; AI shows the text that would go out (the question and what it
  asks about, never more), to copy into any AI app, and turns the pasted reply into cards marked "From an AI app"; the app itself sends nothing. At a pause
  a spark looks for a card near an open question. The lock in Nest's bar lists the open ones, here and in other notes. Ways (`PREF.ask`, Settings › Look):
  `how` three or one at a time, `look` lock or ribbon, `done` by itself or when he says so, `off` and `own` the set. **Field `rb`** (Founder OK 2 Jan 2027) on
  a paper's own entry: `{ k: 'q', a: 'c' | 'g' | 'w', t, ok }` or `{ k: 'ai' }`; older versions keep it. Code: `canvas.js` `window.QNAsk` and "Questions"
  (`q…`, `qa…` the AI panel), `app.js` `ask…`.
- **Ribbons** (3.110): a ribbon on paper or an artboard says what it is for (Idea, Source, To do with a box to tick, Decision, Question: the same as
  Ask) or carries his own words, a purpose or a title. + Ribbon on the card in hand in Nest, the row of a picked thing, an artboard's bar, a tap on a
  ribbon to change it: any colour (the Colours card), the words in a real editor with the formatting bar. On the page it keeps its size on the screen
  when zoomed out: groups keep their words, other cards their sign, very far out nothing. Ribbons in the note's menu or in Nest's bar: every card with
  the same one, in place or in a list with other notes, and putting one on many cards. Ways (`PREF.rib`, Settings › Look): `how` card or stamp, `look`
  band or tab, `see` place or list, `own` his own ones. **Field `rb`** (Founder OK 2 Jan 2027) on the entry of a paper or artboard, beside the values
  of Questions: `{ k: 'r', w, c, i, ta, ok }`; `w` is a little HTML, read only through `QNRib.clean`. Older versions keep it (3.109 shows a small key).
  Code: `canvas.js` `window.QNRib` and "Ribbons" (`rb…`, `RE` the card open, `RS` stamping, `RF` finding), `qMarks` (the page), `app.js` `rib…`.
- **The space** (3.102, #361): a small window over Nest or the page to bring cards together, connect them and write down what follows. It shows an
  artboard of the note (mark `sp` on its entry), so what is in it is saved with the note, and the place mark at its top opens that artboard on the
  page with every tool. The four corners make it fill the screen (3.106.1, #368 to #370): there Notes opens the other notes beside it, as a list or note
  by note (`PREF.space.lib`), by folder and by words; several notes and cards are ticked and brought in together as live cards, one step for Undo, or pulled
  in. Show in Nest puts the space under the card in hand with a connector, so it stays one space; on its card in Nest it is a picture with its connectors,
  and a tap on a card in it picks that card (`PREF.lineage.abp` which artboards get a picture, `spk` whether the cards of a space are always listed). No new
  field in the note file. Code: `canvas.js` "The space fills the screen", "The space in Nest" (`pm…`). Cards, texts, pictures, drawings and artboards go in as linked duplicates, the originals stay: pulled over the window (in Nest
  hold a card; on the page move what is picked), dropped on the Space button beside Nest and Map, or by To the space (a card's foot and ••• in Nest,
  the row of a picked thing, the ••• of a picked text). In it: one finger moves a card or the view, two fingers zoom, a tap picks and each further tap
  adds one, a tap on the only one picked types in it, its dot pulled to another card connects them (again: takes the connector away). New card, or What
  follows: a new card below the ones picked, with a connector from each. Pulled out onto a card in Nest or onto the page, a card shows there too. Take
  out removes it from the space only. Its name opens the list of spaces (new, name, show on the page) and Window or Drawer (also Settings › Look,
  `PREF.space`): the window is moved by its top and sized at the corner; the drawer hangs from the top (at the side on a wide screen) and in Nest pushes
  the note aside. Drawing itself is done on the page (the place mark). Code: `canvas.js` "The space". Older versions keep the mark and show a plain artboard.
- **The space as a clipboard** (3.104). The space used last comes along to every note, until it is put away (or only when pinned). Over another note it
  shows its cards as that note was last saved, and what waits to go in (New): there one gathers, picks and puts down; arranging and writing are done in its
  own note (Go there). **Put down** places everything, or what is picked, under the card in
  hand in Nest, else at the end of the note; on the page in the middle of the screen; a card can also be pulled out to a place. As a plain copy, a copy
  with the way back (a link in its text), or a live card (`qn:` card; of this note itself: a linked duplicate). Picked words are never live, pictures
  come without the way back, whole notes always live. In ••• : one card from all (what Collect's Make card does), pick all, take out what is new. Collect
  puts its words into the space, or uses its own bar as before. Switches in the list at the space's name and in Settings › Look (`PREF.space`: `come`,
  `pinned`, `on`, `over` win / row / strip, `ask`, `as`, `col`, `rec`). Nothing new in the note file. Code: `canvas.js` "The space as a clipboard", `ink.js` `linPour`.
- **One card, changed from any note** (3.105). A live card that shows one text or paper card of another note (`qn:` item with `&c=`, or a note with one
  text box and nothing else) is typed in where it is shown: in Nest, in the space's window, or on the page (double tap with the Text tool, or Type in it
  in the row of a picked one). The words have **one home**, the text box in its own note: at each pause the app saves them there although that note isn't
  open (`cardPut` in `app.js`, as ticking a box in the notes list does), and the normal sync and merge do the rest. Changed there meanwhile: both changes
  stay. It looks like the paper it is at home, with a ribbon that names its note. **In N notes** (also on the original) lists every note, with Go there,
  words of its own (Only here), Make this note its home (the words move; its old home and the others show it from here) and Make it an ordinary card.
  Undo and Redo also change the other notes; in the other note itself there is no step for it. Artboards, pictures, and notes or parts with several
  cards are still changed in their own note. In the note file the item gets `lw` { m, s, c }, the last words it saw (written when it is made, when it is typed in, and when its
  home is deleted, so that it keeps them) and `ow`, words of its own; 3.46 to 3.104 keep both unchanged; words typed on two devices in `ow` are combined
  like a text. Switches in Settings › Look (`PREF.cards`: `type` card / sheet, `scope` all / ask, `sign` name / mark). Code: `app.js` and `canvas.js`
  "One card in several notes".
- **Parts of texts, own words, and cards from other notes** (3.103, #361). A part of a card goes into the space as words picked while typing (Space in the
  small text menu), as words picked on the page with Select (the button in their row, or pulled over the window), or in Nest by ticking lines (a button
  on the card in hand). It is a new card with the words and a link back, or a live part: a linked duplicate that shows only these lines. Both are
  switches, in the list at the space's name and in Settings › Look (`PREF.space`: `how`, `part`; `over` in place of `carry` since 3.104). **A live part** keeps the whole words in the
  file, like every linked duplicate, and `pt` says which lines show; its mark Part · show all opens the whole card for now. Older versions drop `pt` when
  they save and show the whole card. Tables go as a copy. If its lines are deleted in the original, the part keeps them as its own words. **Own words:** a
  linked card can have `lo` in place of `ld`: still linked (the mark, Go there), but what is typed in it stays there and changes elsewhere don't come in.
  From the mark's list on either card, Own words in the window, or Only here while typing in the window (the others then get back the words they had).
  Older versions drop `lo`: a plain card. **From a note** in the window lists other notes, with ticks for several, or cards in them; they show live and
  change in their own note; Own words makes one a card here with a link back. **In another note** To the space asks once which space; the app never writes
  into a note that isn't open, so what is picked waits on the device (`PREF.space.wait`) and goes in when that note opens. A strip counts it, or the window
  comes along. Code: `canvas.js` `QNPart`, "The space: parts of texts", `ldKeep`, `ldTie`; `app.js` `linSpace`, `linWords`.
- Nest (3.84, called Lineage until 3.86): the button beside Map opens a list with Free, Scroll and Nest. Nest shows the note as
  cards under cards: the card in hand, its parent, its siblings, and what is under it. The tree is read from the page, nothing is
  saved for it: what lies in an artboard or on paper is under it (Inside), a connector with an arrow from A to B puts B under A
  (Linked), and a connector without an arrow means Related: no parent, a small tag on both cards (3.86; before, every connector
  was parent and child). Two cards of one artboard joined by an arrow show one under the other. Inside cards come first, then
  linked ones, each in reading order (top to bottom, then left to right). Loose drawing at the top of the note shares one Drawings
  card. Everything edits the page, and Undo works in both.
  - The bar (3.86), on top or on a phone by the thumb: back and forward through the cards visited, the parents of the card in hand
    (tap one to go there, drop a card on one to move it up under it), and the list of every card. On Android the phone's back button
    closes a panel, ends picking, then goes back card by card, and only then leaves the note (the arrow at the top left always leaves).
  - The card in hand: tap to type or rename; a small + on each side (3.93, #322): above and below; on the right it adds under the card, on the
    left a parent between it and the one it had (or existing cards as either): a new card
    (Inside or Linked, and the kind) or an existing one from this note, another note, or a part of one (shown live, as an item with
    the same `qn://note/…` link as Add › Klee notes; nothing leaves that note).
  - Hold a card and drag it: between two cards of its own group they change places on the page; between two cards of another column (3.93, #323)
    it goes under their parent, to that place, and asks as below (at the top of the note it moves at once); onto a card it asks: Move here (with what is under
    it, or only the card, whose children then go up to its old place), Also show here (an arrow is added, nothing moves; for two
    cards of one level it says Link here, as the card then shows under the other only), Related. You stay where you are; a line at the
    bottom has Go there and Undo. Settings › Look has "my default, hold to ask".
  - ••• has Edit on canvas, Change to, Select several (then drag, Put under, Relate or Delete them together, one Undo), Put it under,
    Relate to, Don't show it here, Move up and down, Delete. Swipe sideways or use the arrow keys to go up and down a level. A drawing
    tool opens the card on the page with that tool; the Nest button brings you back. It shows cards (three columns on a tablet) or,
    since 3.89, Lineage (below); an older look, Slide, is hidden since 3.87.2 (#303). A note left in Nest opens in it on that device. A tap on empty space, also
    above the bar (3.93.1), takes nothing in hand (#302), and the card typed in scrolls to stay above the keyboard and the formatting bar (#304).
  - (3.93.3, #330, #333) Words cut from a card in Nest make its paper shorter by as much, never below its usual size, its words or what lies on it; paper around it that was
    only as tall as needed to hold it follows. In the Lineage look the columns stay where a sideways swipe leaves them.
  - (3.89, #303) **Lineage**, the second look (the Nest button, or Settings › Look; kept on the device in `PREF.lineage`: `look`, `cols`,
    `follow`): one column for each level, every card of the level in it, grouped under its parent's name. The card in hand, its parents and
    the first card under it stand on one line; other branches are faint. Phone: one wide column with the next at the edge, or two at
    once; tablet: three columns (two when held upright). The other columns move on a tap only, or as you scroll.
    Typing, +, dragging (at the side of the screen the columns move along), Select several and Undo are those
    of Nest. Cards are built only when they come near the screen (`lg…` in canvas.js).
  - (3.96, #327) **Middle**, the third look: the columns of Lineage, with one wide column in the middle and the levels before and after it small at the
    edges. A card taken in hand comes to the middle, at the height where it was; a swipe sideways brings the next level and picks nothing. The Nest button ›
    Widths, focus, stop, faint: one slider for the main column, or Each level (how many before and after, up to 3, and the share of each).
  - (3.96, #326, #329) In Lineage and Middle, at the same place: **Stop at the end** (off at first; fingers and pen, not a mouse wheel): a swipe scrolls between
    the first and the last card of a group and no further; a new swipe there pulls against an elastic (3.97), and when it gives way the next parent and its
    cards are the active ones; **Faint** and **Set back** for cards of other branches. Kept on the device in `PREF.lineage`.
  - (3.97.1) In Lineage and Middle the first and the last column can be moved sideways as far as the middle of the screen, with one finger or two, and stay
    there; two fingers that only move, without changing the size, move the columns (they sprang back before).
  - (3.97.4, #347, #348) Cards keep their place on the screen: when a tap on another card ends the typing and the keyboard goes (`lnTall` counts with the height from
    before it came; `lnHold` in the Cards look), and when a card is dropped in another place of its group (`dropAt`), which also keeps that group the active one.
  - (3.93, #311) **Size.** Two fingers on the cards, Ctrl and the wheel, or the zoom button: everything in Nest gets smaller or larger, 30 to 200%
    (`PREF.lineage.z`); in Lineage more columns fit when it is smaller. The columns get the CSS `zoom` of that size (`LN.z`, `lnZoomTo`); while the fingers
    move, only the picture is scaled. The + and a card's settings keep about their size.
  - (3.93, #324) **Long cards** show 8 lines at first. A tap opens one (the next tap types) and it stays open until Show less, which stays in sight while you
    read, or a double tap on empty space, which makes all of them short. How many lines, or Whole: the Nest button or Settings › Look (`PREF.lineage.lines`, 0 is Whole).
  - (3.100, #355, #356) **The card in focus**, before it is picked, shows by corners; the others of its group can be fainter and it can be
    lifted, any of the three, with how much: the Nest button › Widths, focus, stop, faint (`PREF.lineage` fc, ff, fl, ffv, flv).
  - (3.100, #351, #352) Every card has its kind at its foot (picture and word); ••• shows only on the card in hand.
  - (3.100, #359) **Space between cards**, to show sets without a parent: pull the + above or below the card in hand away from it, or •••
    › Space above, Space below. Five steps, saved with the card as `gp` (on a text box, a picture, or an entry of paper or an artboard);
    on the page the cards from there on move along, and Tidy keeps it. The space belongs to the place: a card moved away leaves it to the
    next one, and a card put right above or below it joins that side (`lnGap…` in canvas.js). A 3.99 device drops it from plain text boxes and pictures.
  - (3.100, #360) Back, forward and **the strip of cards opened** stand at the right of Nest's bar, at its left, or on a small bar by the
    thumb that is held to move it or to stand it up. A swipe along the strip takes Nest along; a tap goes there (`lnTrail`).
  - (3.90, #299) **A card's own settings.** Shown on request (3.92, #305, #307): the button beside ••• on the card in hand brings
    them out, and they stay out from card to card until it is tapped again. As a row under the card (it waits at the bottom of the screen when the
    card is longer, and stays at the edge with the card's name once the card is scrolled away), or as a panel at the side with every setting; the
    columns get narrower beside it, and on a phone it steps aside while you type (`PREF.lineage.set`, the Nest button or Settings › Look). Left of the line what only this kind has
    (sticky, card, sheet, cardboard: colour, letters, kind; text: colour of the words, letters, align, kind; artboard: background, size, name, clip; picture:
    crop, shadow and soft edge, opacity, turn; voice card: play, add by voice, colour, letters; sound clip: play, write it as cards; link: open, shows
    as, address, opacity; another note and files: open, opacity), right of it what every card has (copy look, paste look, duplicate, lock). The
    arrow opens all settings; "Arrange this row" chooses the buttons for each kind (`PREF.linRow`). Each change is one step for Undo.
  - (3.92, #306) **Colours for cards.** The six paper colours, or any palette of the Colours card in their place (tap the palette's name; `PREF.pal.card`),
    and always My colours below (`PREF.pal.cards`): + adds the colour chosen in the Colours card, hold one to remove it. In a card's settings and in
    the Paper tool. On this device, like the palettes.
  - (3.87.1, #300) A card or artboard that gets bigger in Nest (a new card in it, more words) makes room: everything below it on its
    level moves down by the same amount (or to the right), with its drawings, and the artboards around it grow. What lay over it before
    stays, and so do locked things (`lnRoom` in canvas.js).
  - (3.87.1, #301) The map marks the card in hand. Drag the mark: Nest shows the nearest card as you go; Back returns to where you began.
  - (3.88, #301) On the full screen the map in Nest shows the parents of a card on top and the card itself below (at the side on a
    wide screen) while a finger moves over the page: a tap or a drag picks, Open or a second tap goes there. Its switch: Page, or
    Columns, one list for each level (arrow keys work in both). The way last used is kept on the device (`PREF.lineage.map`). Outside
    Nest the full-screen map is as before.
- Tidy (3.88, #300): the button beside •••, on a page with at least two things to put in order. **Boxes**: what is in an artboard sits
  in it side by side in rows. **Columns**: each top artboard is a column, read top to bottom; loose cards before and after them stand
  in rows of their own. Only places change, and an artboard takes the size of what is in it; what is in what, connectors and the order
  of the cards in Nest stay. One step for Undo. A card moves with the lines drawn on it; a drawing from card to card holds them
  together; linked cards stand beside (Columns: under) the card they hang on. Left as they are: locked things, and what is on an
  artboard with a background or of a ready size (a slide, a web page: moved whole). Paper much taller than what it holds gets shorter (3.97.2), unless it was sized by hand (`hs` on its entry). In canvas.js: "Tidy".
  (3.98, #337, #338) What was placed by hand (`hp` on a text box, a picture, or an entry of paper or an artboard) stays where it is, with the
  drawings on it, and the rest goes round it; what was sized by hand keeps its size. **Choose** in the Tidy card puts a tick box on each of
  them, on the page or in a list (All, None): ticked things are automatic again. Drawings and Nest's own moves get no mark.
- (3.88, #300) On a page with things inside artboards each level has a shade of its own, and names get smaller level by level; far out,
  the names Sticky and Card, and names with no room, step aside. Only on screen: nothing in the note, not in exports. The Tidy card has
  a switch for the shades (`PREF.tidy`).
- (3.98, #342) Names on the page: zoom menu › Names, or Settings › Look. Show All, Only mine (names you gave), When picked, Never; zoomed
  out they step aside, become Short (first letters without room), or shrink with the page. On the device (`PREF.names`); in ink.js: `abLabels`.
- Make a card (3.84), on the bar of picked things: an artboard round exactly what is picked.
- (3.91) **Words with the lasso** (Select): a loop that stays inside one text takes the words in it (at least half of a word; Partly and
  Fully count here too); round all of a card, or of a plain text, it takes the thing as before, and a drawing in the loop goes first. The
  **Words** button makes every loop and tap take words, across cards. New, Adds and Takes out work on words as on things; while words are
  picked, a tap on a word adds or takes it out. The row: Copy, Cut, All in one card, A card for each line, Widen (sentence, line, back to
  the words), ••• (Collect, highlight, colour, the kind of new cards, whether the words leave the text or stay, the row by the words or below,
  Delete). Held for a moment, the picked words can be pulled onto the page (a new card) or between the lines of any text. New cards go to
  the first free place at the right and come up picked. Formatting, bullets and ticks go along; the gap left behind is closed. One undo step.
  Nothing new in the note file: picks are only shown (CSS highlights) and end when the text changes. Locked texts can't be picked.
- (3.87) **Shadow and Soft edge** (Select, shelf 2 of what is picked; for lines, shapes, fills, Text art, pictures and combined shapes):
  a shadow with colour, strength, softness, distance and direction, and a blur of the thing itself. While a shadow is on, handles on
  the thing do the same: a dot for where it falls, a smaller one on the ring for how soft. Saved on the thing as `fx`
  (`{ e, s: { x, y, b, c, o } }`); versions from 3.46 on keep it and draw the thing without it. Lines, shapes and plain fills get
  theirs as a small kept picture (moving is as fast as before), the rest as an SVG filter. In ink.js: "Soft edge and shadow".
- (3.87) **My gradients**, under Fill (Vector shelf 4, shelf 2 of what is picked) and in the Colours card of a fill, a stroke or an
  artboard's background: tap to use, + keeps the one in hand, hold to remove. On the device (`PREF.grads`), like the palettes.
- (3.87) **Copy look / Paste look** (the brushes in the row of what is picked): fill, gradient, pattern, line, shadow and soft edge. After
  Copy look a strip stays: each thing tapped takes the look, until Done. Kept while the app is open, also in another note.
- (3.87) **Artboard size and background**: Size and Background in its bar, or shelf 2 of the Artboard tool. Ready sizes (with none
  picked, tap the page to put one there), exact width and height, Turn; what is on it stays or grows along. The background is a
  colour or a gradient, under everything; saved as `bg` on the artboard (older versions keep it and don't show it). On such an
  artboard ink stays dark in the grey look.
- (3.90, #299) **Locked** text, paper and artboards (Lock in the bar of what is picked, in an artboard's bar, or in Nest): they can't be moved,
  sized, changed or deleted by themselves; a padlock on the corner opens them. What lies on a locked artboard is free. Saved as `lk` on the
  text box (paper too) and on the artboard's entry; versions before 3.90 drop it from the text and paper they save.
- (3.90) **Any paper can have a colour** (`sc`); before 3.90 only stickies showed theirs. On a dark colour the words are light.
- (3.87) **Guide lines** (Guides): rulers along the top and left edge to drag lines out of (drag back to take away), counting from the
  artboard in view; or + Upright / + Level line. With the Guides tool a tap picks one: drag it, type its place, lock it, remove it.
  Shapes, nodes, artboards and moved things snap to them while Lines follow the guides is on. Saved with the note (`gl` next to
  the layers in the drawing file; versions from 3.46 on keep it), merged line by line. Rulers are put away on a turned page.
- (3.85) **Mirror** (Guides, Pen, Vector): a line on the page; what is drawn with Pen, Vector or Fill on one side is also drawn on the
  other (or on all four sides), in the same undo step, as ordinary lines, shapes and fills. Its lower handle moves it, the round one
  turns it (it catches every 15 degrees). Something that is its own mirror image gets no copy. Not saved with the note. **Round** and
  **From the middle** (Vector, with a shape chosen): as wide as high; from the centre outwards. While the pen draws a shape, one finger
  on the page does the first, two do both; on a keyboard Shift and Alt. The size shows while a shape is drawn. **Corners of several
  shapes**: Select shows dots in the corners of picked rectangles, polygons and stars (up to 12); dragging one, or the number on shelf 4,
  sets the corner size of all of them. The row of a picked shape has a Fill button beside the line's colour. **New text** is as wide as
  its words up to 320, then wraps; a width set by hand stays, older boxes too. On a page with an artboard, a double tap below the first
  text starts new text there.
- Scroll mode (3.45, in place of Linear mode): the free canvas with zoom, turning and everything else, but one finger
  (and the mouse wheel) moves the page only straight up and down or straight across the screen, whichever way the move
  starts, even on a turned page. Two fingers still zoom, turn and move freely. The Scroll / Free / Nest button next to Map
  switches it for the note (a shake did too until 3.81, where it starts View only); an upright phone opens notes in Scroll mode (Settings › View ›
  Scroll mode: Phone upright, Always or Never). A note reopens in the mode it was left in; notes left in Linear mode open
  in Scroll mode. Linear mode's code (column, edge arrows, side maps) is kept in the branch `archive/linear-mode`.
- Each note is a canvas: a text box at the top left like Keep; double-tap anywhere for another text box;
  write or draw with a pen (an S Pen draws without switching tools; the finger scrolls); move text and drawings
  with the Move tool; the canvas grows as you need it.
- Drawing: pen, pencil, marker, brush and highlighter with colour, size, opacity and smoothing; whole-stroke and slicing
  erasers; lasso to select, move, resize, rotate, duplicate, recolour and group; nudge and smooth with a reach;
  tap-to-fill closed shapes or draw filled shapes; layers (with previews) with opacity, blend modes, hide, lock and masking.
  The stroke being drawn is painted on a low-latency canvas and only the changed parts of the drawing are redrawn.
  Pen › Finger: a finger draws, moves the page, or (Auto) draws until a pen is used on the device.
  Pen tablet on a computer (3.45.2): Pen › Stabiliser holds the line back with a rope so small shakes do not show; Settings › Pen tablet:
  hold a key (Space by default; or Alt, Ctrl, Shift) and drag with the pen or mouse to move the page; each pen button and the pen's eraser end
  can erase while held, move the page, or undo (the eraser end erases by default; the buttons do nothing until chosen).
  Colours (3.46): the Colours card has a palette to choose (Basic, Pastel, Earth, Vivid, Greys, and your own: New palette…, + Add this colour, Remove…),
  a Recent row, and an eyedropper (the browser's EyeDropper; the button is left out where the browser has none).
  3.57 (#222): no More… button; the card itself has three ways to choose any colour, as tabs: a colour wheel (hue ring with
  a strength/brightness square inside), a square with a hue bar, and sliders (hue, strength, brightness), with the colour's
  hex code to read or type; the card is smaller and the eyedropper has its own icon. (#223) Opening a tool card, the
  Colours card, Layers or History closes the one already open.
  Palettes and recents stay on the device. Pen › Pressure › Curve: Soft, Normal, Firm, or Custom, a graph with two handles to drag (a cubic Bézier
  from no pressure to full pressure); it changes the width each new point is given, so nothing new is saved in a note. Pen › Averaging (3.46)
  follows the average of the last stretch of the line (up to 40 screen pixels), next to Smoothing (rounds the line off) and the Stabiliser (a rope).
  (3.50, own button since 3.60) Select › Flip, turn: Flip left to right, Flip upside down, Turn 90° left/right (as if the side or turn handle had been
  dragged exactly; pictures and Text art keep their reading direction when flipped). Select › Replace: the picked things are
  remembered; what is drawn, written or filled next (any layer) takes their place, layer, front-to-back position and collective
  when Replace is pressed (one undo step; Cancel keeps everything). Select › Tap and lasso: a tap picks, holding adds or takes
  out, a drag draws a loop (with New / Adds / Takes out). Nudge / Smooth › Works on: all under the circle, the first thing
  touched in each stroke, or only what was picked with Select before. Fill › Smoothing: a drawn shape's outline is averaged
  along itself (up to 40 screen px). The Connect card also has the Paper choices. Workspaces (3.54): one button for each of
  Write, Draw, Board, Talk and All tools (each with its picture and colour; Talk's is rose); one tap switches. Voice is in
  Talk (and All), Artboard in Board (and All); Paper (sticky notes, cards, sheets, cardboard) is its own tool in Board (and (3.60) Paper (stickies, cards, sheets, cardboard): the selection's bottom, top and corner handles change its height; empty paper can be picked (tap or lasso); Duplicate copies kind, colour and size; a long press on a card with Text, Paper or Hand starts typing (double tap still does); cards can sit above the title. Leaving the Curve tool drops a lone point and hides the end markers.
  All, and in the other layouts) with its own card, and stays on the Connect card. 3.57 (#221): the Text card holds only text
  tools, in two parts like Affinity's panels: Character (font, size, bold, italic, underline, strikethrough, colour,
  highlight, letter spacing, clear formatting) and Paragraph (Body, H1–H6, quote, code, alignment, lists and indent, line
  spacing, space between paragraphs); with no text box in use they show dimmed with a hint.
  (3.55) The workspace buttons sit in a row at the top, under the tabs; the rail on the left holds just that workspace's
  tools (Hand and Select in every one). Talk: Voice and Transcribe (3.57). Board: Paper, Artboard, Connect and Image (no Colours button in
  Talk or Board). Text, Pen and Erase are in Write, Draw and All tools.
  (3.64) Vector tool (Draw and All, after Curve): **Pen** places nodes (tap: a sharp node with straight sides; drag: a smooth
  node, the drag pulls out its handles; tap the first node to close the path, the last one or Finish to stop; tap an open end
  of a path or curve to go on from it). **Nodes** edits: tap a path or curve, tap a node to pick it, hold to add or take one
  out, drag on empty space to box several; drag nodes or handles; tap the path to add a node, drag it to bend it; the card
  has Sharp / Smooth / Symmetric, Straight / Curved (segments at the picked nodes), Delete, Break, Join, Close, All nodes.
  Nothing joins by itself (the Curve tool's drop-an-end-on-an-end join is gone too); a line joined to a curve with the Curve
  tool's Join becomes a vector path with both shapes kept (it used to turn the curve into a polyline). Select › To vector path
  (curves and pen lines) and Edit its nodes. A path is saved as a Bézier curve with `pa: 1` and `nt` (one letter per node:
  `c` sharp, `s` smooth, `y` symmetric); versions before 3.64 draw and edit it as a Bézier curve and drop `pa`/`nt` when they
  save it (3.64 then works the types out from the handles). New paths take the Pen's colour, size and opacity.
  (3.67) The Curve tool is folded into the Vector tool. **Curve** (replaces the Pen) makes every kind: Line, Catmull-Rom,
  Bézier, B-spline, NURBS, T-spline, by Place points or Trace over (Bézier places nodes as the Pen did: tap a sharp node, drag a
  smooth one, tap the first to close, the last to finish, an open end to go on); a finished curve is let go, so the next tap
  starts another; the kinds set the kind of new ones (and of the one being placed). **Nodes** edits every kind: Bézier curves
  and paths by nodes and handles as before; the other kinds by their control points, each keeping its kind (tap or hold to
  pick several, box pick, drag them, Delete, tap the curve to add a point, Break, Join an end to another curve's end, Close,
  All points, a NURBS/T-spline point's pull, To pen line, and Kind: a curve becomes another kind of the same shape, Bézier
  becoming a path; earlier forms are kept until it is edited). Stroke and fill works on every kind (a curve that is not
  Bézier is drawn from its sampled points; its `vs` is saved as for paths, which 3.66 keeps and draws with the pen brush).
  Select › Edit its points opens the Vector tool's Nodes. The Curve button leaves the rail; Settings › Tools › Separate Curve
  tool brings it back beside Vector (its old card and ways unchanged). Nothing in how curves are saved changes.
  (3.67, #249) Feedback pictures leave out what isn't drawn (the notes screen and closed panels stayed in the page and were
  copied with their styles: 50 s on a Tab S6 Lite, past the limit, so no picture went); the limit is 45 s and your drawing goes
  even when the screen picture fails. The smoothness meter and speed log leave out the time the picture takes. A note is no
  longer reopened when this device's own save reaches Drive (that dropped the selection and the Vector path being placed).
  (3.67, #224) Pictures added to a note keep up to 4000 px on the long side (was 2000).
  (3.68) Booleans on real outlines: Select › Combine shapes › **As a path** (the default; **Keep parts** makes the live shapes,
  as before) with Join, Cut out (the bottom one minus the others), Overlap, Exclude. Each picked thing counts by its outline: a
  fill's own area, a vector path or curve's area (an open one closed back to its start, as for masks), a pen line's path closed
  back to its start, a live shape's result; pictures and Text art only combine as a live shape. The result is one vector path
  (polygon booleans on the sampled outlines; since 3.83.3 each stretch that runs along a vector path, shape or Bézier,
  Line or Catmull-Rom curve is that curve's own piece again, split exactly, with corners on the true crossings, and only
  stretches from pen lines, fills and the other curve kinds are fitted to Bézier pieces within 0.4 units) in the bottom one's place, layer, mask and look (a fill gives a filled path with no stroke). Its holes, and pieces apart
  from it, are its other outlines (a compound path, filled even-odd): a tap in a hole picks nothing, moving, turning or scaling
  it takes them along, Nodes edits the main outline (the card says how many more there are), **Separate** (selection bar and
  Vector card) makes each outline a path of its own; Break and the slicer do the same for them. A live shape picked alone has
  **Make it a path**. Saved (OK given for the vector path object): `sp` on the path ({ h: the other outlines as closed Bézier
  forms, r: three of its own node numbers, q: where those nodes were, n: its cv's length }), written last; the outlines follow
  those three nodes, so a move, turn, scale or mirror by 3.46–3.67 (which keep `sp` untouched and draw only the main outline)
  brings them along when 3.68 opens it again. Polygon booleans: polygon-clipping 0.15.7 (MIT), added to `vendor.js`.
  (3.68, #150) The slicer on a fill: while rubbing it still cuts pieces as before; when the pen lifts, each fill it cut becomes
  the fill as it was minus every spot the eraser touched, one clean outline (the pieces' shared edges showed as hairlines).
  (3.68) Snapping: one switch (Snap in the Vector and Select quick panels, Snapping in their cards) and five kinds, each on
  unless turned off: Nodes (path nodes, curve points, line ends, corners of pictures, text, cards and artboards), Edges (anywhere
  on an outline or box edge), Centres, Grid (the page's grid from Page settings), Guides (ruler, set squares, protractor). The
  Vector tool's placed points and nodes, dragged nodes, handles and points, and a shape's corners land on what is within 10 px
  on screen (a pink square shows it); otherwise their x and y each line up with a node, a centre or a grid line (dashed guide
  line). Select's move lines the selection's outline (left, middle, right; top, middle, bottom) up with others' outlines and
  middles, nodes and the grid. Vector › Nodes: **Line up the picked nodes** (left, centre, right, top, middle, bottom; three or
  more: spread across or down), also for other curve kinds' points. Select › Align › **To its artboard** (the artboard or paper
  the things are on; one thing alone can be aligned there) or **To each other** (as before).
  (3.71) **Make it a fill** (Select a live shape › Combine shapes): the shape's area as it shows now becomes one plain fill
  (rings even-odd, so holes stay holes), with the colour, opacity and pattern of its first fill (or the colour of its first
  line); it keeps its collective and mask. **Make it a path** (3.68) is beside it.
  (3.72) **Edit a part** of a live shape without releasing it: Select the shape, then tap it again (or Combine shapes › Edit a
  part): the part under the tap is picked (the top one there, a cutting part too) and the shape stays live while it moves,
  scales, turns, distorts, takes a colour, a stroke and fill or shape settings, or has its nodes edited (Vector › Nodes; a part
  keeps at least two nodes, and Break and Join need it taken out first). Its bar: the parts as small pictures, Up and Down in
  the shape (the bottom part is the one the others cut), Take out (a separate thing again, just in front of the shape), Delete,
  The whole shape. A shape left with one part becomes that part. Nothing new is saved: the shape keeps its parts as before.
  (3.72) **Back to text**: Text art › To outlines keeps the text on the outline line with the widest spread (saved field `xo`
  on that line: { k, a: the Text art, ids: the outline lines, q: three of its points, i: their numbers, n: its point count,
  b: the outlines' box }); Select the outlines › Back to text puts the Text art back where they are now (moved, scaled, turned;
  mirrored: its own angle), in their colour, and removes the outline lines it listed (lines rubbed into pieces since stay).
  Older versions keep `xo` unchanged.
  (3.73) **Tables and raised/lowered letters in text boxes.** Formatting bar (and the Text card): x² (superscript), x₂
  (3.95) **More for tables (#315).** While typing in a table, handles on it (a tap picks a column or row and opens its bar, a pull
  moves it, a pull between two columns changes the width) and, from the table button, a card with Rows and columns, Sums and
  Look; Settings › Look › Tables switches the handles off. **Sums:** pick from a list (sum, average, smallest, largest, multiply,
  how many; of the numbers above, in the row, or in the whole column), or type `=` and tap cells: + − × ÷ %, brackets, SUM,
  AVERAGE, MIN, MAX, PRODUCT, COUNT, ROUND, ranges (`B2:B4`), `$` for a cell that stays when filling down; row 1 is the heading
  row. Numbers may have ₹, $, €, £, commas (also 1,20,000) and %. Results follow the numbers; a small ƒ marks them; typing over
  one makes it an ordinary number. A sum keeps meaning the same cells when rows or columns are added, moved, sorted or deleted.
  Not in tables with joined cells. **Looks:** Grid, Lines, Stripes, Plain, Colour head; colours of heading, cell, row, column;
  heading column, total row, lines. **--- lines (#317):** tap one while typing for kind, colour, thickness, short. **Connectors:**
  colour, solid / dashed / dotted, thickness, and "Use this look for new connectors".
  (subscript), and a table button: outside a table it adds one (2×2, 3×3, 4×3, 3×5; first row = heading row), inside one it
  adds a row above/below or a column left/right, or deletes a row, a column or the table. Tab: next cell; Enter: a new line in
  the same cell. Saved as Markdown: a pipe table (each column's alignment kept as `:---`, `---:`, `:---:`; a `|` in a cell
  written `\|`; a line break in a cell `<br>`); a table a pipe table can't hold (no heading row, joined cells) is saved as an
  HTML `<table>`; raised and lowered letters as `<sup>…</sup>` / `<sub>…</sub>`. Pipe and HTML tables already in notes (set
  aside as ⟦table N⟧ since 3.27.1) now open as tables; a box that isn't edited is saved exactly as it was. Older versions show
  a table as before (⟦table N⟧, kept as written); raised/lowered letters keep their words in them, but editing that box in an
  older version saves them as plain letters.
  (3.70, #91) A home-made pen tip's **Spacing follows tilt** (pen card, beside Spacing follows pressure): with a pen,
  upright puts the stamps at half the spacing, lying flat at twice it. A line drawn this way keeps the pen's tilt at each
  point (`tl`, one number per point, 0 upright to 1 flat; saved with the Founder's OK); 3.46–3.69 keep it and draw the
  line with plain spacing. A line whose points change in number (a slice, a clean shape) goes back to plain spacing.
  (3.69) Vector V4. Select › **Offset, outline**: **Make offset path** adds a vector path the set distance outside (above 0) or
  inside (below 0) of a fill, closed path, live shape or compound path (holes go the other way), with Round, Mitre or Bevel
  corners, shown dashed while the number or slider changes; an open line gets the outline round it. Grown: just behind the
  original; shrunk: just in front; the original stays. **Outline the stroke** replaces a line's stroke with a filled vector path
  of the same shape (width along, dashes, ends and corners; a pen line or pen-brush curve: its brush outline; a compound path:
  every outline's stroke); a fill it had stays as a stroke-less path just behind, keeping the id. Text on a path: pick one Text
  art and one line or path (any curve kind), Select › **Text on a path** › Put the text on the path; then Along, Lift, Other side,
  Show the path, Release (the text straight again and the path back). Gradients: Stroke and fill › Fill and Stroke paint:
  Solid, Linear, Radial; From, To, an optional Middle colour, Angle (linear), Swap, Fade to clear; spread over the outline's own
  box, turning and mirroring with it. **SVG in**: Add › An SVG, the note's menu, the Vector card, holding Add with SVG code
  copied, or Ctrl+V of SVG code: paths, rectangles, circles, ellipses, lines, polylines, polygons (groups, use, transforms,
  viewBox) become vector paths with their fill, stroke, width, opacity, ends, corners, dashes and gradients; text becomes Text
  art; pictures are left out; a filled shape with several outlines becomes a compound path; several things become one
  collective, sized to fit the view. **SVG out**: Select › Save as an SVG file (the picked things) or the note's menu / Vector
  card › Save the drawing as SVG (every shown layer; text boxes are not part of it); theme colours are written as they look,
  pictures go inside the file. Saved (OK given for the vector path object): on a vector path's `vs`, `fg` (fill) and `sg`
  (stroke) { k: 'l' | 'r', s: [[at, colour, opacity?], …], a: angle }; the plain colours stay (`vs.fc`, `c`: the first stop),
  which 3.66–3.68 draw. On Text art, `tp` { k: the path item, o: start along (0–1), sd, sh, lf }, written last; its x, y, r
  are kept where the text goes straight, which is what 3.46–3.68 draw (and keep `tp` unchanged).
  (3.66) Stroke and fill: a vector path has an exact look (new ones by default; the card's Look › Pen brush brings back the
  brush): stroke on or off, colour, width, opacity, ends (round, flat, square), corners (round, mitre, bevel), dashes (solid,
  dashed, dotted, dash-dot; dash and gap lengths), width along the path (even, taper, thin start, thin end, swell, pinch, or its
  own start, middle and end), and a fill (colour, opacity). Live shapes: the Vector tool's Rectangle, Ellipse, Polygon and Star
  (drag to draw; a tap makes one of a standard size; tap one to change it): rectangle corners (round, straight, concave; one
  size or each corner), polygon sides, star points and inner size, an ellipse whole or as a pie, chord or arc (start and end
  angles). Moving, turning, mirroring or stretching keeps a shape live (its corners keep their size; the corner handle scales
  them); moving its nodes with Nodes, distorting it or slicing it makes it an ordinary path. Size and place: exact X, Y, W, H
  (Ratio keeps them in proportion) and angle (a shape: its own; anything else: Turn by). All in the Vector card (for the path or
  shape being edited, or for new ones) and on the selection bar (Stroke and fill, the shape's settings, Size and place). Saved
  (Founder's OK): `vs` on the path ({ n: no stroke, cp, j, da, pp, fc, fo }) and, for a live shape, `sh` ({ k, x, y, w, h, r, f,
  rc, ck, n, ir, a0, a1, ek }), written last; the nodes are saved as before, so 3.46–3.65 draw the outline as a pen line and keep
  `vs` and `sh` untouched. A shape whose nodes no longer match `sh` (moved by an older version: tried again with its frame moved,
  turned or mirrored to match) is an ordinary path and `sh` is not written again.
  Masks (3.65, #147/#148): pick a line, vector path or fill with the things that should show through it, Select bar › Mask, and
  tap the shape to clip by (Clip by). They show only inside its area (a line's area is its path closed back to its start), on
  any layer, and stay ordinary items: a tap where one shows picks it alone (the mask's edge shows faintly) to move, recolour,
  Replace (the new version goes inside too), erase (only where it shows) or bring forward and back; its Mask card (Inside a
  mask) lists the others, with Take out and The whole mask. A tap on the shape picks it with everything it clips; its card shows
  small pictures of what is inside (tap one to edit it), Show the shape (off: it only clips), Only the shape (move, resize or
  turn it over what is inside) and Release. A mask can go inside another (pick the outer shape with the whole inner mask). When
  made, a line is put just in front of what it clips and a fill just behind it, if they share a layer. Replacing the shape
  passes what it clipped to the new version; Duplicate copies a whole mask as a mask. An artboard or paper picked in Select or
  the Artboard tool has Clip contents: only what is on it and inside its edge shows (text boxes are not clipped). Saved: an
  item inside a mask has `mi` (the shape's id), a shape that only clips `mh: 1`, an artboard that clips `cl: 1`; versions from
  3.46 keep these fields untouched and draw everything whole. A shape that is gone (erased, sliced) clips nothing.
  Movable bars (3.51; 3.97, #331): a tool bar (tools, workspaces, Layers, the Pucks' bar and colour puck) is moved by holding it
  anywhere and dragging; hold and let go opens its menu: Lay it down / Stand it up, Arrange tools, Back to its place. Dragged to
  the top or bottom of the screen it lies, at the sides it stands. Beside a lying tool bar the shelves lie along it, the other
  shelves above (or below). Settings › Look: holding a tool moves the whole bar, or the tool along the bar (pulled out of it, the
  bar comes along); turning at the edges or only from the menu; shelves lying or standing; the short line back on the bars.
  Cards with words or sliders and the size puck have a grip (the short line) to move them. Bars and cards have a resize mark at its bottom right corner (since 3.79 a curve along the corner) where it makes sense: a tool bar flows into more columns or rows (every tool stays
  visible), a card (a tool's settings, Layers, History) gets wider or taller. Kept on the device for each layout and each screen
  kind upright and sideways, always on the screen; a bar dropped on another steps aside. Settings › Tool layout › Reset positions.
  The Wheel moves by its ring as before; the Pucks corner menu stays in its corner.
  History (3.51): the clock button beside Redo opens every step of the open note (Pen line, Erase, Fill, Move, Layer added…),
  oldest first; a tap goes straight to a step, and undo and redo work as before. Drawing after going back keeps the later steps
  as a side branch under the step they left from (tap it to open, tap a step in it to go there); ☆ saves a step by name and keeps
  it even past the 200 steps kept. Lasts while the note is open, on the device only: nothing of it is written in the note.
  Artboards (3.52): the Artboard tool (in every tool layout; in the Board and All tools workspaces) draws named frames on
  the page; drag inside one for an artboard in it (any depth). What belongs to an artboard is worked out from where things are:
  a line, fill, picture, Text art, text box, paper or smaller artboard belongs when its middle is inside (or, chosen in the
  Artboard card, only when all of it is), to the smallest artboard holding it; a collective goes as one. So drawing over an
  artboard adds to it, an artboard drawn over things gathers them, and dragging something off takes it out. Its outline (Artboard
  and Select tools) or its name label (any tool: hold, then drag) moves it with everything on it, also on locked or hidden
  layers, as one undo step. Tap one to pick it: corner and side handles resize it (what it holds is not moved or cut); its bar
  has Name, Export (a PNG cut to its edge, at most 4096 px a side), Delete artboard (what is on it stays) and Delete with
  contents. The edge is only drawn, nothing is cut off while drawing. The Map shows the artboards with their names and a row
  to jump to each. Kept in the note as one list next to the layers in the drawing block (`"ab": [{ id, n, x, y, w, h }]`,
  after `defs`); 3.46 to 3.51 keep it untouched and write the same text, older versions drop it. Two devices: artboards are
  merged one by one, each field from the side that changed it. The Layers panel is unchanged.
  Paper = artboards and recorded membership (3.63, #238): since 3.63 what belongs to an artboard is recorded, not worked out
  from position each time. Each line, fill, picture and Text art keeps `ab` (the artboard it belongs to), each text box keeps
  `ab` in its marker, each artboard keeps `p` (the one around it). It changes only when an artboard is made or resized over
  things (it takes in what lies inside from its own level and lets go of what is left outside), when things are drawn, typed,
  pasted, duplicated or dropped on it, or dragged in or out (a text box counts by where its text starts). Moving an artboard
  or paper over things already there doesn't take them in. Artboards from before 3.63 take what lies in them once, on opening
  (marked `v: 2`). A sticky, card, sheet or cardboard is an artboard with a paper look: its entry in the `ab` list keeps
  `st`, `sc`, `mh` (its height) and `tb` (its own text box, written as a plain box, so 3.52 to 3.62 show an artboard holding
  the text and older versions still show the text). Paper from before 3.63 gets its entry when read (id `p` + the box id, the
  same on every device and both sides of a merge); an entry whose text box is missing gets an empty one back. Picking: a tap on
  paper (or a Select loop all the way round it) picks it with everything on it; a tap on an artboard's outline or name picks it
  (handles and bar, also in Select); Delete on paper takes its own text with it and leaves what is on it. Dragging paper by its
  card moves it as an artboard. Connectors join artboards too (their end is the artboard's id). Text boxes turn with Select's
  turn handle (3.63, #239; the existing `r` field, so nothing new is saved) and can be typed in while turned; paper stays straight.
  Pen › Pressure › Darkness (3.49, pen strokes): the colour itself gets darker where the pen pressed hard and lighter where it
  pressed lightly (up to 70% towards black or white at 100), worked out from each point's width number, while the line stays
  opaque; Pressure › Opacity is separate and can be used with it. Kept in the note as one number per line (`dk`, after the
  points); 3.46 to 3.48 keep it when they re-save, older versions drop it (the line then shows in its plain colour).
  Pen › Speed, taper and minimum size (3.47, pen strokes): Faster = thinner makes a quick stretch of a line thinner than a slow one; Taper thins both
  ends of a line when the pen lifts (not a dot or a tiny tick); Minimum size is the thinnest that pressure or speed will make the line. Like the
  pressure curve they only change the width each point is given and stay on the device, so nothing new is saved in a note; all at 0 (the default)
  the line is exactly as before. How dark the colour gets with pressure is Pressure › Opacity (it already was). With one of the three on, the
  line is kept with the existing Thickness value set to its top and exact widths, so older versions still read and show it the same.
  (3.94) Moving and turning with Select: the box turns along with the thing, and its handles work along the turned sides. While it
  turns, the degrees show by the finger or in the middle; while it moves, its distances to the edges of the artboard it is on, or to
  the nearest things (`mvDims`). A gentle catch (5 px, 2.5°; Stronger 10 px, 5°; Off) holds it at edges and middles, every 45° and the
  angle it began with; it works without Snapping, which stays as above. Artboards, paper and text boxes dragged by themselves catch and
  show distances too; paper doesn't turn. All three on Select's shelf 3 (`INKOPT.lasso.mc / mn / md`). Pen lines, paths, fills and
  collectives keep their angle in `ra` (radians) on the item; nothing is drawn by it, only the box and the Angle number read it.
- Word-style formatting (bold, italic, underline, strikethrough, highlight, colour, size, headings, lists,
  checklists, quotes, alignment, links), saved as Markdown. Undo and redo for everything.
- Smart search on the device: word forms, small typos, "exact phrases", ranked, with highlighted snippets.
- Works offline: notes are saved on the device first and sent to Drive when there's internet and a sign-in.
- A note changed on two devices is combined by itself, nothing asked and nothing lost (since 3.36); a table changed on both is combined row by row (3.92.1).
- Images in notes (saved to Notes › Attachments), at the cursor, below, or side by side with text.
- (3.109.1) A note that holds only words opens without the tools; the tools button brings them, and the next note with a drawing, card or picture on the page has them again (Settings › Tools). Pulling down doesn't reload the app, a reload shows no opening screen, and menus don't scroll the notes behind them.
- (3.107.1) Hold a folder, in the side menu or a tile: let go for its options, or pull it onto another folder to put it inside (Undo on the message).
- (3.107.1) What is picked resizes from all four corners. Nest's settings had their own button (since 3.109.1 they are in the Nest line of the list at Free / Scroll / Nest). On the small map, the dot at the
  frame's corner makes what is on the screen bigger or smaller. Settings › Look › Vibration turns buzzing off.
- Labels work across folders: tap one to see every note with it, narrow by folder, rename it everywhere.
- (3.103.1) Labels for several notes at once: pick them, tap Labels. A tick means all have it, a dash only some. Done, then
  one Undo. Their dates don't change.
- (3.62) Tool names on touch screens: tapping a tool shows its name beside it for about 1 s (Settings › Tool names; on by default
  on touch devices), because hover names do not show on the Tab S6 Lite. The Write rail no longer jumps when Text art opens its
  quick panel (#241). Bars show their grip on the phone too, in a light colour on dark bars, and the two-row/column mark is
  visible (#243); while a bar is dragged it snaps (with guide lines) to the left edge, middle and right edge, and under the
  workspace row, the middle and the bottom. A tool card opens on the left of a rail that sits in the right half, and the voice bar no longer leaves room for such a rail. Voice › Audio only (#225): record with no words; tap where the clip goes; the
  clip lands on the page and in Drive › Attachments and Transcribe can write it later. (On Android, Phone speech and a
  recording cannot share the microphone; Gemini, Groq and Sarvam record and write together.)
- (3.62, #242) Usage analytics (`usage.js`, modelled on `perf.js`), on by default, Settings › Usage turns it off, shows what is
  kept and deletes it. Only counts, names of buttons and tools, durations and positions: never text, titles, words, search
  terms, file names or drawings. Kept on the device in IndexedDB `qn-usage`: a summary per day for 90 days and the last about
  3,000 events, written in batches when the app is idle (never while a pen or finger is down). A short summary goes with every
  feedback report; Settings › Usage › Send summary now posts one feedback issue labelled `usage` in the private feedback
  repository only. The relay (`server/sign-in-helper.js`) must be redeployed once for the label to be applied.
- (3.79) One tap on a tool opens its **shelves** (the default; Settings › Look › Palette): a narrow **primary** shelf beside the
  rail with the most used sub-tools and sliders, and an arrow at its foot for each further shelf (up to five in all). One
  further shelf is open at a time; a **pinned** one stays and opens with the primary. Hold an arrow (or hover with a pen or
  mouse) to look at its shelf. Starting a line closes the shelf that isn't pinned. Icons only: hold a button for its name.
  On a one-column shelf a slider is a button with its number: drag it, or tap it for a full slider. **Moving:** drag a shelf by
  its name (the primary by its •••) beside or below the primary, to the other side, or anywhere; a side chosen once is used by
  every tool with no place of its own. The app moves a shelf only when the keyboard or the screen's edge would hide it, and it
  goes back after. **Resizing:** pull the corner; what doesn't fit scrolls. **•••** holds the help, Arrange (drag buttons within
  a shelf, to another one over its arrow, + adds a shelf, an empty one goes), Reset, Tools to the other side, Close. While typing
  on a phone with the Text tool the primary lies above the keys and the formatting bar stays away (its buttons are all on the
  shelves). Kept on the device in `PREF.shelf` (`order` per tool; `dev` per layout and screen kind); nothing goes into a note.
  In app.js: `SHELF` (what sits where at first), `shKey` (a control's key), `shTake` (lifts the controls out of the card that
  setTool makes, so what they do is unchanged), `shPlace` (where each shelf goes). A control not in `SHELF` lands on the last shelf.
- (3.83) **Ready pens**: the Pen's second shelf, My pens. Save this pen keeps the pen as it is (brush, own tip, colour, size and every
  slider) under a name; a tap brings it all back. Changes made while drawing don't touch the saved pen: a dot shows there are some, a
  tap on the pen drops them, holding it has Keep the new settings, the name, Duplicate and Remove. Tapping a brush (Pen, Pencil…)
  goes back to the pen as it was before a ready pen was taken. Arrange can put any pen on any of the Pen's shelves. With an older palette
  they are in the Pen's card. Kept on the device in `PREF.pens`; nothing goes into a note. In app.js: "Ready pens".
- (3.80) The **selection bar** is on shelves as well (while Palette is Shelves; with an older palette it is the bar of before): a slim
  row by the picked thing (Colour, Duplicate, Delete, Collective…) with arrows for Colour and line, Place and size, Shapes and
  paths, Keep and send. What the smaller bars held (Arrange, Align, Flip, Lock…) lies on these shelves directly; only Crop and
  choosing a mask's shape keep a line of their own. The open shelf goes to the side away from the thing and never under a tool
  bar. Picking something else closes the shelf that isn't pinned. The row can be dragged by its ••• and then stays there; the
  ••• menu also puts the shelves **beside the tools**, in the place of Select's own shelf (its first button brings that back),
  and has Arrange and Reset. One arrangement for everything that can be picked. On the device only, in `PREF.shelf` (tool name
  `pick`; `pick` = beside the tools, per layout and screen kind). In ink.js `barParts` gives every button at once and what they do
  stays there; in app.js the same shelf functions work on a second set (`PK`, through `shIn`), placed by `pkFit` and `pkRest`.
- (3.79) The selection bar (and the bar beside picked nodes) stays where it is while things or the page are moved, faint while
  dragging; afterwards it moves only if it would cover what is picked, a tool bar or the screen's edge, to the nearest free place.
- (3.79) Every "any colour" button (Pen, Fill, Text art, Vector and Select's stroke and fill, gradients, words in a text box, the
  page's grid and texture) opens the app's own Colours card: `colourPop(anchor, target)`.
- (3.75, #282/#284; since 3.79 under Settings › Look › Palette) One tap on a tool opens its **palette**: the sub-tools (what the quick panel held) on top, the card's
  settings in tabs below (one tab per heading of the card; Vector's Kind stays with the sub-tools), 44 px buttons, and every
  help text behind an **i** (tap it, or hover with the pen). It stays open while you draw; the tool again or × closes it,
  ▾ folds it to the sub-tools; the last tab is kept per tool. Settings › Look › Palette: **Beside the tools** (at
  most 60% of a phone's height, 72% of a tablet's), **Sheet** (along the bottom of a phone, beside the tools on
  a tablet), **Slim bar** (the sub-tools and one button per tab; the tab's settings pop up from it; a tap on the page closes
  the pop-up) or **As before** (quick panel, card on a second tap). The card's html is built as before and regrouped
  (`palettize` in app.js), so every setting and its handler is unchanged; the quick panel is not shown while a palette is on.
- (3.76, #279) Nudge / Smooth has a third sub-tool, **Width**: **Thicker / Thinner** change a line only where you rub (a
  hold does nothing); **Taper, Thin start, Thin end, Swell, Pinch, Even** give the whole line the circle touches that shape
  at the width it has now. Pen lines keep exact widths per point (the line looks the same when Width first takes it over;
  a line rubbed past the widest number gets a bigger size); vector paths keep them in Width along, which may now hold up
  to 64 values along the path (start, middle, end = 3). Curves with the pen look are left alone, with a message.
- (3.93.2, #312) **× closes the note** and takes it off the open notes; you are at the list, with Undo. Back leaves the note open. Settings › Look ›
  The × that closes a note: Beside Back (first) or At the far right (`PREF.noteX`, on this device).
- (3.93.2, #319, #320) **What is picked** (text or paper, on the page) shows a curve at its bottom right corner: drag it to resize (text: its width).
  The ••• above its right corner has Duplicate, Lock, Bring to the front and, last, Delete this sticky / card / text. Both keep their size at any zoom.
- (3.93.2, #325) **Default** goes back to the usual colour: of paper and words in a card's settings, of a sticky in the Paper tool, of words in the Colours card.
- (3.81) **Open notes as a list** (#292 #293 #296): their number sits in the top row after the back arrow and a "|"; a tap
  opens the list: tap a name to go there, the eye shows the note under its name, the pin, and × closes it (the note stays).
  At the foot: Open a note, Close all (a message offers Undo), and Reopen (the last thing closed; again for the one before;
  the last 10 are kept). **Pins**: "With this note" (the two notes show each other as a tab) and "Always" (with every note).
  Pinned notes show as tabs under the top row on a phone, in it on a tablet. A pin stays when the note is closed, also with
  Close all; Unpin is behind the pin. Kept on this device (`PREF.tabPin`), never in a note. Settings › Look › **Open notes** ›
  Strip of tabs brings back the pill and strip of 3.76, described next.
- (3.81) **View only** (#290): in the zoom menu, or shake the phone (not while recording). Every button goes but "Exit
  view" (3.87.1, #298: top right, or top left once dragged there, `PREF.voSide` on this device); one finger, the pen or the mouse moves the page, two fingers move, zoom and turn it (Scroll mode, the lock and Turn
  with two fingers still count). Nothing can be typed, drawn, ticked, picked or undone. Exit, another shake, Back or Esc leaves it.
- (3.76) **Tabs start hidden** as a small pill at the top right (tab count, +, Close all; on a phone it keeps clear of
  the tool rail and the workspace row, on a tablet it sits in the top row). Tap the count to show the strip; +, Close all
  and ⌃ (hide) stay at the strip's end while the tabs scroll. Kept on each device.
- (3.76) Settings › Look › **Full screen** on this device (on by itself on Android tablets): entered at the first tap after
  opening, and again after Android's Back leaves it; it hides the phone's clock and battery bar too.
- (3.76) **The app's own text menu**: picking words in a text shows Cut, Copy, Paste, Select all, and under ⋮ Share,
  Search the web, Translate, Collect, Link (Paste asks leave to read the clipboard). Trial: Settings › Look › Android's
  own text menu, **Try to hide it** (default; stops the long-press menu event in texts) or Show it. A mouse keeps the
  browser's own menu.
- Android "Share to Klee" for links and text (once installed).
- Keeps sending changes while the phone sleeps (Background Sync in the service worker, Android Chrome).
- (3.77) **Nudge** grabs and pulls (#250, #251): what is under the circle at touch down (or, on empty page, the first things
  the circle comes to) follows the pen's whole move; the pull fades along the line from the spot grabbed, so another part of
  the same line close by stays; lines that meet there stay joined, a fill follows its outline, a fill on its own moves as one
  piece. Strength sets how broad the pull is. **Pinch and twist** stay under the fingers once started (#254). **Vector ›
  Nodes:** a small bar beside the picked nodes: Sharp, Smooth, Symmetric, Delete, Break (#258). **Paper tool:** Add closes the
  card (#262); a double tap on empty space adds the kind added last (#263); in Paper and Select a drag on a name label moves
  it at once (#264). **Selection bar:** hold a button (finger or pen) for its name (#256).
- (3.77) On touch screens the rail, the workspace column, the formatting bar, the selection bars and the chips have 44 px
  buttons, colour swatches 32 px with a 44 px touch area (#275); with a mouse alone the sizes are as before. The rail (and the
  workspace column) turns into two columns by itself when its tools don't fit, and back (#274); a size set by hand stays.
  The picked-notes bar fits a phone (Combine is an icon; hold for names, #276). Settings keeps ✕ and a row of its parts at the
  top (#277). While recording with the bar hidden, the pill sits under the tab strip at the left (#278).
- A feedback button (drag it anywhere; hide it in Settings; since 3.61 it drops picked words, the keyboard and pop-ups before the picture, stays above the Open tabs pictures, the note you write rises above the keyboard, and the ⇅ button moves the drawing bar to the bottom): takes a picture of the whole app to draw on, asks for a
  problem, idea or question, and saves a note in "Feedback" (or an existing "Bug reports" folder) with the picture and
  the details (version, device, what was on screen, the last taps and any errors) and a short speed summary (`perf.js`: frame
  times, pen delay, redraws, saves and syncs as averages, the worst 5% and counts, and for slow frames how long scripts ran versus drawing the page and which function and where in the file was running and what started it (Chrome's long-animation-frame, by code name; the time the feedback picture takes is kept apart); kept on the device in localStorage, numbers
  only: no note text, titles or drawing positions). `bug.js`, with `screenshot.js` (html-to-image, MIT) for the picture.
- Updates only when you tap **Update now** (Settings › Check for update).
- A cloud icon shows at a glance whether every note is in Drive; a banner appears only when something needs you.
- Stays signed in with the optional sign-in helper (see below).

Anywhere other than https://vikmmn.github.io it opens in demo mode with a pretend Drive.

## Note files
`YYYY-MM-DD HHmm <title or first words>.md`, in Notes › Inbox, with front matter for `id`, `created`,
`updated`, `labels`, `pinned` and `source` (notes, keep, notion or obsidian), then `# Title` and the note.
Checklists are `- [ ]` / `- [x]` lines; underline, highlight, colour and size are small inline HTML tags.

(3.92) How a text box's words are aligned is in its marker, since Markdown can't say it: `"ta":"c"` (centre, `r` right, `j` both sides) for the whole
box, or, where paragraphs differ, a list of `[which paragraph, how, a short mark of its words]`; the mark finds the paragraph again after a merge or
an edit in another app. Without `ta` everything is at the left, as before. Older versions drop the field when they save the note.

(3.95) `tb` on a `qn:box`: how its tables look and what they work out, `[{ "i": which table, "m": a mark of its heading row, "l": look,
"c": [[row, a mark of its first cell, column, { "b": "#colour", "f": "SUM(ABOVE)" }]] }]`; look: `n` lines (`across`, `outer`,
`none`; all when missing), `st` stripes, `hc` heading colour (`-` none), `tr` total row, `fc` heading column, `nh` heading row not shown as one, `lc` / `lw`
line colour and thickness, `w` column widths in %. `hr`: the look of `---` lines, `[[which line, a mark of the words before it,
{ "k": "line|dash|dot|double|wave", "c", "w", "s": short }]]`. The table itself stays Markdown and each result an ordinary number in
it, so any app can read it; a number changed elsewhere is worked out again when the note opens here. When two devices changed the
same text box, sums are taken out before the texts are combined and worked out again afterwards (`QNTab.mask` / `unmask`,
merge.js), so a total is there once. A connector in `qn:links` may have `c` colour, `s` (`dash`, `dot`), `w` thickness. Versions
before 3.95 drop `tb` and `hr` when they save the note (the numbers stay) and keep a connector's fields.

A drawing may hold things this version does not know (3.46): item types, extra fields on an item or a layer, extra keys next to `layers` in the block.
Opening and saving a note keeps them and writes them back unchanged (items of an unknown type stay out of sight: not drawn, picked or erased), so an
older version never strips a newer version's drawing. A drawing with none of these is written exactly as before. Extra keys next to `layers`
are kept too (3.46.1: `notes.js` now hands the whole block to `QNInk.normalize`; `defs` are still ignored). A layer that holds only unknown items survives a merge.

A plain note is just Markdown. A note laid out on the canvas has one section per text box after a hidden
marker with its position, and its drawings in one hidden block at the end. Obsidian and other Markdown apps
hide the markers and show the text in reading order:

```
<!-- qn:box {"id":"b1","x":190,"y":150,"w":170} -->
Text of that box
<!-- qn:ink
{"groups":[{"id":"g1","x":20,"y":120,"strokes":[{"c":"ink","s":3,"p":[[0,0,0.5],[10,10,0.5]]}]}]}
-->
```

## Files
| File | What it is |
|---|---|
| `index.html` | The page and its look |
| `app.js` | The screens: notes grid, folders, a note, menus, formatting bar |
| `canvas.js` | The note canvas: text boxes, pointer input, moving, undo/redo |
| `ink.js` | The drawing engine: layers, brushes, erasers, lasso, nudge/smooth, fills, previews |
| `perf.js` | The on-device speed log (ring buffers, summary for feedback reports; starts again with each app version) |
| `privacy.html` | The privacy page linked from Google's sign-in screen |
| `search.js` | Search on the device |
| `notes.js` | Note file format, the copy on this device, syncing with Drive (notes and folders) |
| `vendor.js` | Bundled libraries: TipTap (rich text + Markdown), perfect-freehand (ink), markdown-it (previews); polygon-clipping appended (3.68). Rebuild notes below |
| `drive.js` | Google sign-in and Google Drive (plus the pretend Drive for demo mode) |
| `config.js` | Settings: sign-in key, sign-in helper address, Readables folder, version number |
| `server/sign-in-helper.js` | The Cloudflare Worker that keeps you signed in and carries feedback to GitHub (deployed separately, holds no data) |
| `sw.js` | Makes it installable, holds updates until approved, and sends changes handed over while the phone sleeps |
| `manifest.webmanifest`, `*.png` | App name, icons and the Android share target |
| `demo-data.js` | Pretend notes for demo mode only |
| `import.html`, `import.js`, `zip.js` | One-time copy from Google Keep (Takeout): reads the export from Drive in pieces, writes Notes › Keep |
| `notion.html`, `notion.js` | One-time copy from a Notion "Markdown & CSV" export, writes Notes › Notion |
| `vault.html`, `vault.js` | One-time copy of an Obsidian vault folder (read from the computer), writes Second brain |
| `excalidraw/` | Excalidraw library and fonts, used only by the vault copy to draw Excalidraw drawings as pictures |

## Copying notes in from Keep or Notion
These are one-time copies, not syncs. Open them from the Folders menu › Settings › Copy notes in.

Keep: open `import.html`, pick the Takeout export (found in Drive automatically,
or chosen from the device), look inside, then Import. Everything goes to Notes › Keep (archived notes to
Keep › Archive, Keep's Trash to Keep › Trash, images and recordings to Keep › Attachments). Running it again
skips what is already there.

Notion: open `notion.html`, pick the export zip (Settings › Export all workspace content › Markdown & CSV, with
sub-pages in folders). Pages go to Notes › Notion, sub-pages in folders named after their parent page, files to
Notion › Attachments, Tags become labels. Running it again skips what is already there.

Obsidian: open `vault.html` in Chrome or Edge on the computer and choose the vault folder (it is only read). Notes go to
Second brain in the vault's folders; each note's id is `vault-` plus a hash of its path, so `[[links]]` become
`qn://note/<id>` links before anything is saved. Excalidraw drawings (drawn by the Excalidraw library) and `.canvas`
files become PNG pictures on the note's page (tiles of up to 4096 px, about 2 px per unit, fewer for very big boards),
with their words in a text box below. Pictures and files go to the main Attachments folder, named by a hash of their
contents. Tables become one line per row (text boxes don't keep tables). Skipped: hidden folders (.obsidian, .trash,
.space…), `001 Template`, `.mdb`, `.js`/`.css`/`.json` files and empty notes. Running it again skips what is there.

## Syncing while the phone sleeps
When the app goes to the background it writes its unsent changes to an outbox in IndexedDB and registers a
Background Sync. The service worker sends them with the current Google sign-in even after the app is frozen,
and updates the note's copy on the device. The app takes back anything not yet started when it comes back, so a
change is never sent twice. Where Background Sync isn't available (iPhone), the app sends what it can before freezing.

## Speed on busy pages and with many notes (3.44.4 to 3.48.0)
- **Moving the page.** On a page with many things drawn (250 or more), moving, zooming and turning use a picture of
  the page (Settings › Smoothness › page picture) or, where the page can't be a picture (picture off, text art,
  shapes, live windows, clipping layers), make the page its own layer for the graphics chip while it moves. Either way
  the lines are not drawn again on every frame; a moment after the view stops, the page is drawn sharp again.
  Smaller pages are drawn as before.
  (3.82, #290) The map is one picture on a canvas, painted a few ms at a time (`mapPaint` in ink.js) and only while no pen or
  finger is on the page and it is still; a move of the page shifts only the frame. (3.70, #59/#60) The Fill tool's shape being drawn has its own layer,
  made once per shape, so its pattern's picture is not made again on every pen move.
- **Opening the app.** The copy on this device is read in batches of 300 notes with a moment for the screen in
  between, and a note's drawing is turned from stored text back into lines only when something first needs it (its
  card, opening it, syncing it). The stored records are unchanged: any earlier version reads them.
- **Saving.** Each drawn item's stored text is kept and reused while the item is unchanged, so a save after one
  stroke doesn't write out the whole drawing again. This relies on the rule undo already depends on: a saved item is
  never changed in place (a change makes a copy, or goes through `invalidate()` in `ink.js`).
  (3.44.6) The last Drive file text kept with each note is no longer copied on every save (the stored record is the
  same), and a save waiting for a quiet moment holds off until the stroke being drawn has ended.
  (3.70, #175) The open note is saved in pieces in a second IndexedDB database, `quick-notes-parts`: a small head
  (everything but the drawing and the last Drive text, plus the list of pieces) and those two texts cut into pieces
  between items (about one item in 16 ends a piece, chosen from its id), each piece written once. A stroke writes the
  head and the piece it changed. Closing the note, or the app going to the background, writes the whole note into its
  usual record in `quick-notes` (the layout every earlier version reads); closing also deletes its pieces. On opening,
  pieces left behind (the app was stopped first) are used if the record is still the one they were built on (a
  fingerprint of its version, dates, Drive details and text lengths); otherwise the record wins.
- **Layer look.** Dragging a layer's opacity slider, hiding or showing a layer, or changing its blend now changes only
  that layer in place (3.44.5); before, each step built every line of the page again. (3.48.0) Adding, deleting,
  moving or masking a layer makes the layer groups again but keeps every unchanged line's element and moves it into
  place; each line's page markup is kept while the line is unchanged (same rule as saving). Opening a busy note
  (over 400 things) puts the first 200 on the page at once and the rest a few dozen at a time between frames,
  bottom first; anything that redraws the page meanwhile finishes the rest straight away.
- **Layers panel while drawing.** Each layer's little picture is kept while that layer is unchanged (3.44.6). After a
  stroke, undo or erase with the panel open, the panel updates at once but the changed layer's picture is redrawn
  only once the pen has rested about a second (never during a stroke); before, every layer's picture was built again
  from every line after each stroke (about a quarter of a second on a busy page on the Tab S6 Lite).
  (3.48.0) The pictures are shown as images made from each layer's drawing (a layer with pictures or live windows
  keeps the vector copy), so rebuilding the panel after a tap no longer restyles every line of the note; where the
  panel goes is worked out when it opens or the window or tool rail changes, not after every tap.
- **Fingers and pen on a busy page (3.48.0).** Where the page area sits on screen is measured once when a pen or
  finger comes down (and its size kept by a resize watcher), instead of on every move: each measurement after a
  change forced the browser to restyle and lay out the whole page inside the move handler. The page picture used
  while moving hides the drawing with opacity rather than visibility, which restyled every line.
- **Folders drawer (3.48.0).** Notes per folder and per label are counted in one pass, not once per folder.
- **Device copy (3.48.0).** A note's stored record that is exactly the same as the one this device last wrote for it
  (for example Drive's change list bringing this device's own upload back) is not written again. The record layout is unchanged.

## Feedback to the developer (through the sign-in helper)
The feedback button sends each report (words, the annotated picture and the details) through the sign-in helper to
a **private** GitHub repository, as an issue; the picture goes into its `shots/` folder. Reply on the issue and the
app shows the reply to the sender (a dot on the feedback button, a message, and Settings › Your feedback and
replies), where they can answer back. Each install has a random ID it keeps to itself; an issue holds only a
fingerprint of it, so only that install can read or answer its conversation. Closing an issue shows "Resolved".
Until this is set up, feedback is saved in the sender's own Drive › Feedback, as before.

1. **GitHub** › New repository › `quick-notes-feedback`, **Private**, with a README.
2. **GitHub** › Settings › Developer settings › Fine-grained tokens › Generate: only that repository;
   permissions **Issues: Read and write** and **Contents: Read and write**. Copy the token.
3. **Cloudflare** › the sign-in helper Worker › Edit code: paste the new `server/sign-in-helper.js` › Deploy.
   Settings › Variables and secrets: `FEEDBACK_REPO` (text) `vikmmn/quick-notes-feedback`, and
   `FEEDBACK_TOKEN` (secret) the token.

## Staying signed in (the sign-in helper)
Google gives a web app only one-hour sign-ins. `server/sign-in-helper.js` is a tiny Cloudflare Worker (free plan)
that turns one sign-in into a lasting one: it swaps Google's one-time code for a lasting permission, seals it with
your own key, and later turns the sealed copy into fresh one-hour sign-ins, silently. Nothing is stored on Cloudflare.
With `TOKEN_SERVER` empty in `config.js`, the app keeps using one-hour sign-ins.

One-time setup:
1. **Google Cloud Console** › Google Auth Platform › Clients › the Serendipity web client (still under the old name at Google):
   add the authorized redirect URI `https://vikmmn.github.io/quick-notes/`, and copy the client secret
   (Add secret if none is shown).
2. **Google Auth Platform › Audience**: set the publishing status to **In production**. In Testing, Google ends
   lasting sign-ins after 7 days. Google then shows an "unverified app" screen when you sign in: tap
   Advanced › Go to Serendipity (Google still shows the old name) (fine for your own use).
3. **Cloudflare** (dash.cloudflare.com, free account) › Workers & Pages › Create › Worker, name it
   `quick-notes-signin`, Deploy, then Edit code: paste `server/sign-in-helper.js` and Deploy.
4. The Worker's **Settings › Variables and secrets**:
   `CLIENT_ID` (text, the ID in `config.js`), `CLIENT_SECRET` (secret), `SEAL_KEY` (secret, any long random text),
   `ALLOWED_ORIGIN` (text, `https://vikmmn.github.io`).
5. Put the Worker's address (`https://quick-notes-signin.<your-account>.workers.dev`) in `TOKEN_SERVER` in
   `config.js`, bump the version, push.
6. In the app: Update now, then Settings › Sign in with Google, once.

## Knowing everything is in Drive
The cloud at the top right: a tick when every note is in Drive, an arrow while changes are on their way, struck out
when offline (notes are safe on the phone). It turns amber, with a banner on the notes grid, only when something
needs you: a sign-in, a note changed on two devices, or changes that haven't reached Drive for 10 minutes while
online. Tap the cloud for details.

## Releasing an approved update
1. Change `VERSION` in both `config.js` and `sw.js` (e.g. 1.0.0 → 1.0.1).
2. Push the changed files.
3. In the app, tap **Check for update**, then **Update now**.

## Rebuilding `vendor.js` (3.73)
The first part of `vendor.js` (up to its license comment) is one esbuild bundle; polygon-clipping (3.68) is appended after it
unchanged. Versions: Tiptap 3.34.0 (`@tiptap/core`, `pm`, `starter-kit`, `extension-highlight`, `-text-style`, `-list`,
`-text-align`, `-image`, `extensions`, `-table`, `-superscript`, `-subscript`), tiptap-markdown 0.9.0, markdown-it 15.0.3,
perfect-freehand 1.2.3; install with `npm i --before=2026-11-16T23:59:00Z …` so the ProseMirror packages are the ones of the
first bundle. The entry file imports those, defines `makeEditor` (the same options as before, plus Table with
`resizable: false` and a Markdown serializer for alignment and `\|`, TableRow, TableHeader and TableCell with an `align`
attribute, Superscript, Subscript, and Enter = line break in a cell; since 3.95 also `look` on tables and --- lines (`@tiptap/extension-horizontal-rule`), `bg`, `f`, `v` on cells, drawn by `window.QNTab`), `getMarkdown`, and sets `window.QNLib = { makeEditor,
getMarkdown, getStroke, md: new MarkdownIt({ html: false, linkify: true, breaks: true }) }`; bundle with
`esbuild entry.js --bundle --minify --format=iife`, then put the result in place of everything before
`/*! Bundled license information`. Built without the new extensions, it matches the pre-3.73 bundle (same code, other
short names).
