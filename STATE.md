# Serendipity: state

Kept up to date by the developer chat after each release. **This repo is public: no personal details, no quota or planning notes.**
The Manager chat reads this file to stay informed. Newest first; keep the last 10 releases.

**Latest release:** 3.44.0 (30 Nov 2026)

## Releases
| Version | Date | Issues / PR | Verified | Not tested |
|---|---|---|---|---|
| 3.44.0 | 30 Nov | feedback #178, #179–#184, #191. Root cause of the navigator/Linear reports: `clampPage()` forced 100% zoom and the column's place on every view change, so pinch, −/+, Fit everything and sideways moves were silently undone in Linear mode. Linear mode now zooms 10–600% (no turn), moves sideways within the column; goTo/glide/frame/pointTarget made zoom-aware. Map: fixed window size, zoom capped so the frame never covers the window, no −/+ in Linear mode, hairline edges when zoomed out. Feedback pictures: scrolled map now captured as seen (html-to-image dropped scroll, so maps looked blank). Fit everything: empty paper cards count, fits into the area clear of top bar/rail/navigator button. T-spline close: smooth bridge instead of one far point (old fit threw control points to 0,0) | `node --check` canvas.js, curves.js, bug.js, app.js, config.js, sw.js. Node run of `QNCurves.close()` on a U-shaped T-spline: old reaches (0,0), new stays inside the shape. Node run of the map's hairline regex on sample markup. Linear zoom maths traced by hand at z = 0.5, 1, 2 (frame ↔ glide ↔ column range agree; z = 1 equals 3.43 exactly) | Everything on a device or in a browser (none in this session): pinch/pan in Linear mode, map pinch after a jump, map window size, Fit everything with the rail on either side, the feedback picture of a scrolled map, Curve close on the tablet |
| 3.43.0 | 27 Nov | feedback #143, #144, #152, #153, #154, #156, #157, #159, #162, #166 (part), #167, #169, #170, #171 (one navigator for both modes, map keeps its zoom after a jump + edge arrows; workspace rail fits between tabs and quick panel; back closes search; image menu placement; colour button lit; pictures redraw on arrival; no typing with drawing tools; one lock badge per locked group; zoom-aware fill smoothing; no long-press menu on the page; a drawn fill shape goes on top, not under pictures) | `node --check` on canvas.js, app.js, ink.js, config.js, sw.js | Everything on a device: no browser run in this session. #166's hold-still cancel is a guess at the cause (Android long-press menu). Navigator on a turned free canvas is approximate (frame drawn axis-aligned) |
| 3.42.0 | 25 Nov | PR #61: Curve tool (curves.js) | not recorded | not recorded |
| 3.41.4 | 24 Nov | PR #60: Grid/Texture rows, Layers list scrolling | not recorded | not recorded |
| 3.41.3 | 24 Nov | PR #59: feedback #128–#136 (toolbar/layout, slice eraser, circle-and-hold) | not recorded | not recorded |
| 3.41.2 | 24 Nov | PR #58: feedback #125 (reorder tools by hold-and-drag) | not recorded | not recorded |
| 3.41.1 | 24 Nov | PR #57: feedback #121–#124, #126–#127 | not recorded | not recorded |

("not recorded" = before this file existed. From the next release on, fill both columns.)

## Open now
- **Linear navigator / zoom (#115, #130, #154, #156, #157, #179–#184, #191):** 3.44.0 removed the root cause (Linear mode locked at 100%). Waiting for the Founder to confirm on the device.
- **#178 Curve close:** T-spline close rebuilt in 3.44.0; confirm on device.
- **#160 ghost row** ("› › › … Free ×"): probably drawn only in the feedback screenshot; 3.44.0 found html-to-image also drops scroll positions (fixed for the map). Waiting for the Founder to say whether it shows on the real screen.
- **Possible data/sync problems, unverified:** #68 (drawn shapes missing), #101 (note not appearing on another device), #105/#106 (slow cross-device sync), #158 (pictures wait for "Copying to Drive"), #161 (selection drops by itself, maybe a sync refresh). Needs a test before any change; don't touch notes.js / merge.js blindly.
- **#146 undo after a refined shape:** undo keeps items by reference and every path read (pen hold-to-shape, Nudge/Smooth, Curve Trace, moving) records properly; need to know which tool made the shape "faired".
- **#150 seams on a rubbed fill:** cause found: the eraser cuts a fill into up to 16 wedge pieces around its circle, and their shared edges show as hairlines. Fix needs a polygon union (merge the pieces back into one outline); not in the code yet.
- **#166 hold-still cancel:** shipped a guess (Android long-press menu took the pointer); confirm on device.
- **Feature requests from #137–#169 (for planning):** flip/rotate 90° (#138); nudge/smooth modes (#139, #140); history tree (#141); replace tool (#142); Paper options to the connector tool, artboards (#145); masking and arrange (#147, #148); one tap/lasso select mode with add/subtract (#149); lag diagnostics (#151); colour on the rail per tool, palette, recents, picker, fill smoothness (#162, #164, #165); "All" out of tap-cycling (#163); 2-/3-finger tap undo/redo (#168); movable ribbons (#137).
- **#172:** its picture is missing from the feedback repo.
- Feedback issues are never closed. Close one only after the Founder confirms the fix on their device.
