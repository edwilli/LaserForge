# LaserForge

A personal project for running my Falcon 5W: a LightBurn-style designer and G-code sender that
runs in the browser, with a small Python server that talks to the laser and streams the jobs.

Built for a Creality Falcon 5W (GRBL 1.1, 400 × 415 mm, origin front-left, homing enabled), but
anything running GRBL 1.1 with laser mode (`$32=1`) should work.

## Running it

```bash
pip install pyserial              # once; lets the server drive the laser
python laserforge_server.py       # opens http://localhost:8765 in your browser
```

Use Chrome or Edge. Keep the `app/` and `vendor/` folders next to `laserforge_server.py`.
Everything LaserForge needs (React, htm, opentype.js, three.js and the fonts) is in `vendor/`, so it works
with no internet connection.

The server streams the G-code to the laser, so a job keeps running if the browser closes, crashes
or the computer locks; reopen the page and it reattaches. The page always needs the server: it
can't be opened as a file on its own.

### Updating

If the folder is a git clone: stop the server, run `git pull`, start the server again, and reload
the page. Your material library, machine settings and saved job are kept (they're in
`laserforge.db` and friends, which git leaves alone).

Options:

| Option | What it does |
|---|---|
| `--lan` | Also reachable from other computers on your network (see below). |
| `--code=MYCODE` | With `--lan`: choose the access code instead of using a generated one. |
| `--plain` | Plain text output instead of the live console dashboard. |
| `--no-browser` | Don't open a browser window at startup. |
| `--port=8765` | Use a different port. |
| `--data=FOLDER` | Keep the material library and saved job in another folder. |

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
  fonts, SVG and DXF import, images with Floyd–Steinberg / threshold / grayscale dithering, rotation,
  resize handles, and spline outlines that clip an image to just the part you want engraved.
- **QR codes**: the QR tool (Q) places a code; type a link or any text (UTF-8) and change it any
  time. Error correction, quiet zone, size, and **invert** (burn the light squares, for dark
  materials like slate). Burned as one Fill pattern.
- **Material test**: *🧪 Material test…* in the Job panel makes a grid of squares to find the right settings for a new
  material, in Fill or Line: power down the rows, speed across the columns. Passes are either the same for every square,
  or there is one grid per pass count, side by side. The values are engraved along the edges, and the squares burn
  lightest first. Afterwards click the best square on the bed and press *Save as preset…*: the library form opens with
  that square's settings and the material filled in.
  **Image** mode tests resolution: select an image first, and the test is copies of it at several lines/mm across the
  columns, with an optional row per dithering mode or per power. The original is hidden so it isn't burned; click the
  best copy and save it as an image preset.
- **Box maker**: *📦 Box maker…* in the Job panel makes a box to your sizes (inside or outside), with each piece
  on its own layer. **Wood**, finger-jointed: a *lid box* (the lid sits on top, held by a lip that fits inside), with
  optional **rounded corners** where a living-hinge wall bends round the corners; a *drawer box* (a case and a drawer,
  with a face and a finger notch); a *sliding-lid box* (liners and rails glued inside make the channel), with a
  pull on the lid: a small lip glued along its front edge, a notch, or none. Drawer and sliding-lid boxes can open on
  the front or on the side. Thickness,
  clearance, kerf (joint tightness) and finger width are set in the form. **Cardboard / cardstock**: a one-piece
  mailer tray with a tuck-in lid; the fold lines are a separate layer that burns first, scored at low power or
  perforated.
  *🧊 Show 3D preview* shows the box assembled from its real pieces, beside the form and following its settings:
  drag to turn it, scroll to zoom, *Pull apart* to see how the pieces go together, and open the lid or drawer.
- **Flip**: mirror a layer left–right or top–bottom, as it looks on the bed (images, vectors and
  text). With several layers selected the whole group mirrors, so they swap sides too. Saved with
  the project.
- **Selecting several layers**: Ctrl+click, Ctrl+drag a box, Shift+click a range in the layer
  list, or Ctrl+A. Drag, nudge with the arrow keys, duplicate or delete them together, **align**
  them (left, centre, right, top, middle, bottom; to the selection, the first one picked, or the
  bed) and **distribute** them with equal gaps.
- **Laser settings for several layers**: with several layers selected, one card sets the preset, mode, speed,
  power, passes and interval for all the shapes (and one for all the images). A field whose layers differ shows
  *mixed* until you type a value.
- **Groups**: *Group* (Ctrl+G) keeps layers together: clicking one on the bed selects them all, and they drag,
  nudge, align and duplicate as one (Alt+click picks a single layer). In the layer list a group is a folder you can
  rename, fold up or hide in one click. *Ungroup* (Ctrl+Shift+G) splits it again.
- **Line width** (Fill layers): open lines in a Fill layer are traced once, one dot wide; give a width and they're
  thickened to it and filled like the shapes around them.
- **Splitting an imported design**: when an SVG or DXF of several parts comes in as one layer,
  **Separate outlines** puts the outermost outlines in one layer (to cut) and everything inside
  them in another (to engrave); **Break into parts** makes one layer per part (e.g. per standee).
- **Fill** engraves each separate shape on its own, nearest first and from its nearest corner, so the
  head doesn't sweep across the gaps between shapes on every row (overlapping shapes stay together,
  so what burns is unchanged). **Next shape** skips one filled shape at a time.
- **Overscan** (machine settings, 3 mm by default): every image and fill line starts that far before the shape
  and runs that far past it with the laser off (a lead-in and lead-out), so the head is at full speed while it
  burns and the edges don't come out darker. Gaps inside a fill row are crossed at speed with the laser off.
- **Saya maker**: select a closed blade outline and click **Make saya**. It makes the top, the
  U-shaped middle spacer (open at the mouth) and the bottom as cut layers: the cavity is the blade
  plus a clearance, swept toward the mouth so the blade always slides out (a choil can't trap it), and
  the outside is the cavity plus a wall, following the blade or as a rectangle. An optional **handle
  notch** runs the edge side past the heel so the blade sits deeper, cutting the spine side back for
  the handle with an angled step (spine side guessed from the choil, or the straighter side). An optional
  retention pin hole (1/8" by default) goes in the choil / finger notch, through the top and bottom.
  The outline is hidden so it isn't burned.
- **Layers**: cut, fill and image settings per layer, visibility toggles, job order (engrave
  before cut), and **tabs** that hold parts in place until the end of the job.
- **Material library**: presets by material › thickness › name, stored in SQLite; import from a
  LightBurn `.clb` library with `tools/clb_to_laserforge.py`.
- **Machine settings** (bed size, max power, jog, spots, alignment points) are stored by the
  server too, so every browser sees the same ones.
- **Placement**: spot flashes to mark positions on the material, frame, two-point alignment to
  match the design to material that's already on the bed, a reference photo layer, and a measure
  tool to scale it.
- **Preview**: draws the toolpaths the G-code really makes (not the design), brighter for more
  power, with an optional travel overlay. Drag the slider through the job to see what burns when,
  with the time at each point, or press Play (1× to 500×).
- **Running jobs**: time-left estimate, pause/resume, **Next shape** to skip the rest of the
  shape that's burning, and **Save & stop for later**, which can be resumed after a power-off
  (it makes you home first so the rest lands in the right place).
- **Safety**: an `ALARM` from GRBL (limit switch, etc.) stops the job straight away; you have to
  home before running anything else.
- **Projects**: save and open `.laserforge` files, with images and custom fonts stored inside.
- **Console dashboard**: a read-only live view of the laser, job and head position in the terminal
  running the server.

## DXF files

**Import SVG / DXF / image** (or drag the file onto the bed) reads ASCII DXF files from CAD programs
such as Fusion 360, AutoCAD, Inkscape or LightBurn, at their real size:

- Lines, polylines (including rounded corners), circles, arcs, ellipses, splines, and blocks are
  read. Lines and arcs that meet end to end are joined, so a shape drawn as separate lines becomes
  one closed shape you can fill or clip with.
- Units come from the file. Old R12 files don't say, so they're read as mm; if one comes in 25.4×
  too small, it was drawn in inches.
- Text, dimensions, hatches and 3D objects are skipped, and the log says what was skipped. Convert
  text to curves (explode it) in the CAD program first.
- Binary DXF isn't supported; save as ASCII DXF.

## Converting a LightBurn library

```bash
python tools/clb_to_laserforge.py "My Library.clb" my-materials.json
```

This writes a `.json` file (`laserforge-materials.json` if you leave off the second name) that you
can import from the material library panel.

## Code layout

| Path | What's in it |
|---|---|
| `laserforge_server.py` | The server: serves the page, stores presets and settings in SQLite, talks to the laser, the console dashboard. `VERSION` here is the one place the version number is set. |
| `app/index.html` | The page shell; loads the stylesheet, the libraries and the scripts below in order. |
| `app/style.css` | All the styles. |
| `app/js/core.js` | React shortcuts, machine settings and small helpers. |
| `app/js/shapes.js` | SVG import, image processing, toolpaths, drawing and text. |
| `app/js/dxf.js` | DXF import. |
| `app/js/gcode.js` | Tabs, layer placement and clipping, and G-code for jobs, framing and spots. |
| `app/js/qr.js` | QR codes (encoding by qrcode-generator, outlines merged with Clipper). |
| `app/js/mattest.js` | Material test grid: the settings for each square, their order and the label layout. |
| `app/js/boxes.js` | Box maker: finger joints from the box's faces, the living-hinge wall, the sliding-lid and drawer parts, the cardboard mailer. |
| `app/js/box3d.js` | The box maker's 3D preview (three.js): each piece extruded and put where it goes, the hinge wall swept round its corners. |
| `app/js/saya.js` | The saya maker's geometry (offsets and booleans with Clipper). |
| `app/js/preview.js` | Reading the G-code back into moves and drawing the preview. |
| `app/js/library.js` | The material library panel. |
| `app/js/machine.js` | Talking to the laser through the server. |
| `app/js/panels.js` | Small inputs and the Spots and Alignment panels. |
| `app/js/canvas.js` | The bed canvas and its tools. |
| `app/js/app.js` | The main App component. |
| `vendor/` | Bundled libraries and fonts. |
| `tools/` | The LightBurn library converter. |
| `tests/` | Automated tests. |

There's no build step: the scripts are plain files that share their top-level names, so edit and
reload.

## Tests

The `tests/` folder has browser tests that run against a simulated GRBL laser, plus server tests.
They run automatically on GitHub for every pull request. See [tests/README.md](tests/README.md).

## Files LaserForge creates

These are next to the server (or in `--data`) and are not part of the repo:

- `laserforge.db`: the material library and machine settings
- `laserforge_saved_job.json`: a job saved with **Save & stop for later**
- `laserforge_access.json`: the `--lan` access code

## Licenses

LaserForge is MIT licensed (see `LICENSE`). The bundled libraries in `vendor/` keep their own
licenses, in `vendor/licenses/`: React and opentype.js (MIT), htm (Apache 2.0), Clipper (Boost Software License 1.0), qrcode-generator (MIT), three.js (MIT), and the
fonts from Fontsource (SIL Open Font License 1.1).
