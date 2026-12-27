# LaserForge tests

These tests drive the real app in a headless Chrome against a **simulated GRBL laser**, so they never
move or fire the Falcon. Run them after changing anything in `app/` or `laserforge_server.py`.

## What's here

| File | What it checks |
|---|---|
| `grblsim.py` | A small GRBL 1.1 simulator on a pseudo-terminal: 15-move planner, flow control, feed hold, soft reset, homing, Alarm lock, and `ALARM:1` on demand (send it `SIGUSR1`). |
| `helpers.js` | Shared test code: start the simulator or a server, open the app with the internet blocked, draw shapes, connect. |
| `specs/offline-and-editor.spec.js` | The app loads and renders text with **no internet** (libraries and fonts from `vendor/`); the server serves nothing outside `vendor/`; shapes, passes, job order, tabs and undo. |
| `specs/alarm.spec.js` | An `ALARM` mid-job stops the job: nothing more is sent, the log explains it, Start stays locked until you home. |
| `specs/jobs.spec.js` | **Next shape** skips exactly the rest of the shape that's burning; a job survives the browser closing, and the reopened page can skip; **Save & stop for later** → power off → home → resume gives exactly the same moves as an uninterrupted run. |
| `specs/settings.spec.js` | Machine settings and spots are stored by the server and shared between browsers; settings from 0.21 (kept in the browser) move over; the settings API rejects bad values; the page shows the server's version. |
| `specs/dxf.spec.js` | DXF import: every entity type, loose lines joined into closed shapes, an exact NURBS quarter circle, upside-down (mirrored) arcs, blocks, inches, R12 files with bulges, skipped text, and the import button. The files come from `fixtures/make_dxf.py`. |
| `specs/multiselect.spec.js` | Selecting several layers (Ctrl+click, Ctrl+drag box, Shift+click range, Ctrl+A, Esc), moving them together (drag and arrow keys), align to the selection / first selected / bed, distribute with equal gaps, one-step undo, duplicate and delete. |
| `specs/lines.spec.js` | The Line tool: Enter, Esc, right-click, double-click and the Finish line button all keep the line open; Close shape closes it; Esc with one point cancels; a Fill layer fills closed shapes and only traces open lines. |
| `specs/split.spec.js` | Separate outlines and Break into parts on `fixtures/standees.svg` (four standees in one layer, one outline in two pieces, open lines inside one): the right paths end up in the right layers, nothing moves (also when rotated), one undo restores it. Also checks SVG circles import as one closed path. |
| `specs/plates.spec.js` | Plates: a new plate starts empty, the layer list, Ctrl+A and the G-code use only the current plate, a layer moves to another plate, an empty plate is removed and the others renumber, a group moves together, and plates survive save and reopen; the packer never overlaps pieces or leaves the plate, across 30 random sets; the box maker spreads a box too big for one bed across plates with every move on the bed and every piece present. |
| `specs/preview.spec.js` | Preview: G-code read back into moves (burn length, travel, times, head position), the canvas shows burns only up to the slider's time, Play advances, the time matches Estimate, Esc or any edit closes it, and an image job previews quickly. |
| `specs/fill.spec.js` | Fill shape by shape on `fixtures/islands.svg` (separate squares, one with a hole, an overlapping pair): the burned length matches the area exactly, travel is under 1 m (the old row-sweeping fill was over 6 m), and Next shape skips one filled shape.; with overscan every fill row starts and ends with a laser-off run of the overscan distance in the direction of the burn, and overscan 0 burns straight from the start of each row |
| `specs/groups.spec.js` | Several layers at once: the selection's settings card shows mixed values, one change sets all of them (one undo step each), and a preset applies to all; groups: Ctrl+G, a bed click selects the group, Alt+click one layer, dragging moves the group, rename, duplicate makes a new group, fold, ungroup, hide the group; Line width engraves an open line in a Fill layer that wide. |
| `specs/saya.spec.js` | Saya maker: walls and clearance measured on a knife with a finger notch, the blade never touches the spacer, the notch is swept clear, the mouth is open, the 1/8" pin hole lands in the finger notch clear of the blade (and none is guessed without a notch); the handle notch is cut on the spine side and the edge side runs past the heel; the button makes top / middle / bottom layers, hides the outline, and undoes in one step. |
| `specs/flip.spec.js` | Flip: a shape mirrors in place (also when rotated, as it looks on screen) and back again, survives saving the project; images flip; a selection mirrors as a group and swaps sides. |
| `specs/qr.spec.js` | QR codes: the burned G-code is drawn back into a picture and decoded with a real QR reader (jsQR): a link, a changed UTF-8 text, inverted for dark materials, more error correction, a bigger quiet zone; too much text is refused and the code is kept. |
| `specs/material-test.spec.js` | Material test: a Fill grid has every power × speed square once, labelled, burned from least to most energy; clicking a square and *Save as preset…* saves its settings with the material filled in; a grid per pass count puts Line grids side by side, headed by their pass count, still lightest first overall; the same passes for every square, with labels off; one undo removes the test; Image mode needs a selected image, makes copies at each resolution with a row per dithering mode, hides the original, and saves the chosen copy as an image preset. |
| `specs/burn-order.spec.js` | Burn order: engrave first puts the fill before the cuts, as listed follows the layer list and warns when a cut comes before an engraving, the list numbers match the G-code, and the choice survives save and reopen; Alt+arrows and dragging reorder the list, one undo puts it back; a layer dropped onto a group lands outside it, a group row drags the whole group, and a layer dragged out of its group leaves it. |
| `specs/box-maker.spec.js` | Box maker: the volume of each finger-jointed box (lid, sliding lid, drawer case) is sampled and every point of wood belongs to exactly one piece; every piece of every style, at several sizes and with or without kerf, is one solid outline with no corner joined by just a point; the living-hinge wall is as long as its centreline and has as much tab as the bottom has notch; each wooden style from the form makes its pieces as cut layers; outside sizes measure as asked; the cardboard mailer is one outline with its folds burned first; a box too small for its walls is refused; the 3D preview of every style assembles to the box's outside size, opens beside the form, its slider moves the drawer, and it shows why a box can't be made; a box that opens on the side is the same box turned, with its short opening wall along the other edge; the sliding lid's pull is a lip (a strip that fits between the rails), a notch, or none. |
| `specs/project.spec.js` | Save a `.laserforge` project, reload, open it: same layers, same G-code; hidden layers aren't burned. |
| `test_server.py` | Server checks without a browser: host-header check, `app/` and `vendor/` paths (nothing outside them), the version filled in, JSON-only POSTs, and the `--lan` access code (login page, cookie, wrong-code lockout, this computer never locked out). |

## Running them

You need Python 3, Node.js 18 or newer, and a POSIX system for the simulator's pseudo-terminal:
**Linux, macOS, or WSL on Windows** (plain Windows can't run `grblsim.py`). `pyserial` must be
installed (`pip install pyserial`), because the server talks to the simulator through it.

```bash
cd tests
npm install                      # once
npx playwright install chromium  # once, downloads the test browser
npm test                         # the browser tests (about 3 minutes)
python3 -m unittest test_server  # the server tests (a few seconds)
```

The browser tests start their own server on port **8766** with its data in `tests/.work/`, so they
never touch the LaserForge you normally run on 8765 or your material library. The save-and-resume
test starts and stops another server on 8767, and the settings test one on 8772. The server tests
use 8768 and 8769.

On GitHub, `.github/workflows/tests.yml` runs both sets of tests for every pull request and every
push to main. If a run fails, the Playwright report is attached to it.

Useful extras:

- `npx playwright test alarm` runs just one file; `-g "Next shape"` runs tests whose name matches.
- `npm run test:headed` shows the browser while it runs.
- After a failure, `npm run report` opens a report with a step-by-step trace of what the page did.
- `CHROMIUM_PATH=/path/to/chrome npm test` uses a Chrome you already have instead of Playwright's.
- `PYTHON=python npm test` if your Python 3 isn't called `python3`.

The LAN tests in `test_server.py` connect to this computer's own network address. They're skipped
when the computer has no network address.

## Using the simulator by hand

```bash
python3 tests/grblsim.py /tmp/port.txt /tmp/moves.log 0.2
cat /tmp/port.txt          # e.g. /dev/pts/4: type this into LaserForge's port box ("Through the server")
kill -USR1 <pid>           # trip a hard-limit alarm mid-job
```

The third argument scales move times (0.2 = five times faster than the real machine; 0 = every
move takes 12 ms). Add `alarm` as a fourth argument to start locked, like a GRBL with homing enabled.
`moves.log` lists every move the "machine" finished, plus `<RESET>`, `<HOMED>`, `<ALARM:n>` and
`<REJECTED>` markers.
