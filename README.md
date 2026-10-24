# LaserForge

A personal project for running my Falcon 5W: a LightBurn-style designer and G-code sender that
runs in the browser, with a small Python server that can stream jobs to the laser on its own.

Built for a Creality Falcon 5W (GRBL 1.1, 400 × 415 mm, origin front-left, homing enabled), but
anything running GRBL 1.1 with laser mode (`$32=1`) should work.

## Running it

```bash
pip install pyserial              # once; lets the server drive the laser
python laserforge_server.py       # opens http://localhost:8765 in your browser
```

Use Chrome or Edge. Keep `laserforge.html` and the `vendor/` folder next to `laserforge_server.py`.
Everything LaserForge needs (React, htm, opentype.js and the fonts) is in `vendor/`, so it works
with no internet connection.

Options:

| Option | What it does |
|---|---|
| `--lan` | Also reachable from other computers on your network (see below). |
| `--code=MYCODE` | With `--lan`: choose the access code instead of using a generated one. |
| `--plain` | Plain text output instead of the live console dashboard. |
| `--no-browser` | Don't open a browser window at startup. |
| `--port=8765` | Use a different port. |
| `--data=FOLDER` | Keep the material library and saved job in another folder. |

### Two ways to connect

- **Through the server** (recommended): the server streams the G-code, so a job keeps running if
  the browser closes, crashes or the computer locks. Reopen the page and it reattaches.
- **Browser USB**: the page talks to the laser directly with Web Serial. No server needed, but the
  tab has to stay open for the whole job.

### Using it from another computer (`--lan`)

```bash
python laserforge_server.py --lan
```

Other computers open `http://<laser computer's name>:8765/` and must enter the **access code**
printed in the console (and shown in the dashboard's title bar). The code is saved in
`laserforge_access.json`, so it stays the same across restarts; start with `--code=NEWCODE` to
change it, which also signs out every other computer. After 5 wrong codes in 5 minutes, that
computer has to wait. The laser computer itself never needs the code.

This is a lock against people on the same Wi-Fi, not internet-grade security: the connection isn't
encrypted. Don't expose the port to the internet.

## Features

- **Design**: rectangles, ellipses, lines, polylines, freehand pen, text from bundled or your own
  fonts, SVG import, images with Floyd–Steinberg / threshold / grayscale dithering, rotation,
  resize handles, and spline outlines that clip an image to just the part you want engraved.
- **Layers**: cut, fill and image settings per layer, visibility toggles, job order (engrave
  before cut), and **tabs** that hold parts in place until the end of the job.
- **Material library**: presets by material › thickness › name, stored in SQLite; import from a
  LightBurn `.clb` library with `tools/clb_to_laserforge.py`.
- **Placement**: spot flashes to mark positions on the material, frame, two-point alignment to
  match the design to material that's already on the bed, a reference photo layer, and a measure
  tool to scale it.
- **Running jobs**: time-left estimate, pause/resume, **Next shape** to skip the rest of the
  shape that's burning, and **Save & stop for later**, which can be resumed after a power-off
  (it makes you home first so the rest lands in the right place).
- **Safety**: an `ALARM` from GRBL (limit switch, etc.) stops the job straight away; you have to
  home before running anything else.
- **Projects**: save and open `.laserforge` files, with images and custom fonts stored inside.
- **Console dashboard**: a read-only live view of the laser, job and head position in the terminal
  running the server.

## Converting a LightBurn library

```bash
python tools/clb_to_laserforge.py "My Library.clb" my-materials.json
```

This writes a `.json` file (`laserforge-materials.json` if you leave off the second name) that you
can import from the material library panel.

## Tests

The `tests/` folder has browser tests that run against a simulated GRBL laser, plus server tests.
See [tests/README.md](tests/README.md).

## Files LaserForge creates

These are next to the server (or in `--data`) and are not part of the repo:

- `laserforge.db`: the material library
- `laserforge_saved_job.json`: a job saved with **Save & stop for later**
- `laserforge_access.json`: the `--lan` access code

## Licenses

LaserForge is MIT licensed (see `LICENSE`). The bundled libraries in `vendor/` keep their own
licenses, in `vendor/licenses/`: React and opentype.js (MIT), htm (Apache 2.0), and the fonts from
Fontsource (SIL Open Font License 1.1).
