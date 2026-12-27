# LaserForge

A LightBurn-style designer and G-code sender for GRBL diode lasers. It runs in your browser, with a
small Python server that talks to the laser and streams the jobs, and it works with no internet
connection. Part of [Thoughtwell Studios](https://thoughtwellstudios.com).

![The box maker: a sliding-lid box laid out on the bed, with the 3D preview pulled apart](docs/box-maker.png)

It's built for a Creality Falcon 5W (GRBL 1.1, 400 × 415 mm, origin front-left, homing enabled),
and it's used in a knife-making shop. Anything running GRBL 1.1 with laser mode on
(`$32=1`) should work.

**Highlights**

- Design and import: shapes, text, SVG, DXF and images, with Line, Fill and Image layers.
- A material library and a **material test** that burns a labelled grid of settings, so you can
  click the square that looks best and save it as a preset.
- A **box maker** for finger-jointed wooden boxes (lid, drawer, sliding lid, living-hinge corners)
  and cardboard mailers, with a 3D preview.
- A preview of the real toolpaths with timings, and jobs that keep running if the browser closes.

## Laser safety

LaserForge switches a laser on. Wear eye protection rated for your laser's wavelength, never leave a
running job unattended, keep ventilation and a fire extinguisher at hand, and only burn materials
that are safe to laser (no PVC or vinyl). Start each new material with a test. The software comes
with no warranty (see the license); safe operation is up to you.

## Getting started

You need:

- a GRBL 1.1 laser connected by USB, with laser mode on (`$32=1`);
- Python 3.8 or newer;
- Chrome or Edge.

Download LaserForge with `git clone https://github.com/edwilli/LaserForge.git` (or *Code → Download
ZIP* on GitHub), then in its folder:

```bash
pip install pyserial              # once; lets the server drive the laser
python laserforge_server.py       # opens http://localhost:8765 in your browser
```

Keep the `app/` and `vendor/` folders next to `laserforge_server.py`. Everything the page needs
(React, htm, opentype.js, three.js and the fonts) is in `vendor/`.

The server streams the G-code to the laser, so a job keeps running if the browser closes, crashes or
the computer locks; reopen the page and it reattaches. The page always needs the server: it can't
be opened as a file on its own.

### Updating

If you downloaded it with git:

1. Make sure no job is running. Stopping the server stops a running job; wait for it to finish, or
   use **Save & stop for later** first.
2. Stop the server (Ctrl+C in its window).
3. Run `git pull` in the LaserForge folder.
4. Start the server again, with the same options as before (`--lan`, `--port`, `--data`).
5. Reload the page and check the version number in the top bar.

Your material library, machine settings and saved job are kept: they're in `laserforge.db` and
friends, which git leaves alone, and the server upgrades the database itself when needed.

### Options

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

![A material test grid and an image engraving in the toolpath preview](docs/preview.png)

### Designing

- **Shapes and text**: rectangles, ellipses, lines, polylines, a freehand pen, and text from the
  bundled fonts or your own.
- **Import**: SVG, DXF (see below) and images. Drag a file onto the bed or use *Import*.
- **Editing**: move, resize, rotate, **flip** left–right or top–bottom (several layers flip as a
  group, so they swap sides too), duplicate and nudge with the arrow keys.
- **Several layers at once**: Ctrl+click, Ctrl+drag a box, Shift+click a range in the layer list,
  or Ctrl+A. Move, nudge, duplicate or delete them together, **align** them (left, centre, right,
  top, middle, bottom; to the selection, the first one picked, or the bed) and **distribute** them
  with equal gaps.
- **Groups**: *Group* (Ctrl+G) keeps layers together. Clicking one on the bed selects them all, and
  they move, align and duplicate as one (Alt+click picks a single layer). In the layer list a group
  is a folder you can rename, fold up or hide in one click. *Ungroup* is Ctrl+Shift+G.
- **Splitting an imported design**: *Separate outlines* puts the outermost outlines in one layer (to
  cut) and everything inside them in another (to engrave); *Break into parts* makes one layer per
  part.
- **QR codes**: the QR tool (Q) places a code for a link or any text, editable later, with error
  correction, quiet zone, size, and **invert** for dark materials like slate.
- **Plates**: for jobs with more parts than fit on one board. The tabs under the bed (*Plate 1 | Plate 2 |
  +*) each hold their own layers; the bed, the layer list, Frame, Start, Preview and Save G-code use only the
  plate you're on. *Move to plate…* sends selected layers (with their group) to another plate, and an empty
  plate can be removed.
- **Projects**: saved as `.laserforge` files, with images and custom fonts stored inside.

### Layers and burn settings

- **Line, Fill and Image** layers, each with its own speed, power and passes.
- **Burn order** (Job panel): *Engrave first* burns images, then fills, then lines, so parts are engraved
  before they're cut free; *As listed* burns straight down the layer list. Drag layers in the list (or
  Alt+↑/↓) to reorder them; the number beside each layer is its place in the burn. Saved with the project.
- **Several layers at once**: with several selected, one card sets the preset, mode, speed, power,
  passes and interval for all of them; a field where they differ shows *mixed*.
- **Fill** engraves each separate shape on its own, nearest first, so the head doesn't sweep across
  the gaps between shapes. **Line width** engraves open lines in a Fill layer at a set width, filled
  like the shapes around them.
- **Overscan** (machine settings, 3 mm by default): every image and fill line starts before the
  shape and runs past it with the laser off, so the head is at full speed while it burns and the
  edges don't come out darker.
- **Tabs** hold parts in the sheet until the end of the job.
- **Images** are engraved with Floyd–Steinberg dithering, threshold or grayscale (power follows the
  shade), at a resolution in lines per mm. A spline outline can clip an image to just the part you
  want.
- **Hidden layers aren't burned.**

### Material library and tests

- **Material library**: presets by material › thickness › name, stored in SQLite. Apply one to a
  layer, or to many at once. Import a LightBurn `.clb` library with `tools/clb_to_laserforge.py`
  (see below).
- **Material test** (*🧪 Material test…* in the Job panel): a grid of squares in Fill or Line, power
  down the rows and speed across the columns, with the values engraved along the edges. Passes are
  either the same for every square or one grid per pass count. The squares burn lightest first.
  Afterwards click the best square on the bed and press *Save as preset…*.
- **Image test**: copies of a selected image at several resolutions, optionally with a row per
  dithering mode or per power, to find the best settings for photos.

### Generators

- **Box maker** (*📦 Box maker…* in the Job panel): a box to your inside or outside sizes, one layer
  per piece.
  - **Wood**, finger-jointed: a *lid box* (the lid sits on a lip that fits inside), optionally with
    **rounded corners** where a living-hinge wall bends round them; a *drawer box* (case, drawer
    and face); a *sliding-lid box*, with a lip, a notch or nothing to pull the lid. Drawer and
    sliding-lid boxes open on the front or the side. Thickness, clearance, kerf (joint tightness)
    and finger width are set in the form.
  - Pieces are packed onto the bed, turned where that fits better; what doesn't fit goes on the next
    plate.
  - **Cardboard and cardstock**: a one-piece mailer tray with a tuck-in lid; the fold lines are a
    separate layer, scored at low power or perforated, that burns first.
  - **3D preview**: the box assembled from its real pieces. Turn it, zoom, pull it apart, and open
    the lid or drawer.
- **Saya maker**: select a closed blade outline and click *Make saya*. It makes a three-layer
  wooden sheath: a top, a U-shaped middle spacer open at the mouth, and a bottom. The cavity is the
  blade plus a clearance, swept toward the mouth so the blade always slides out, and the outside
  follows the blade or is a rectangle. Options: a **handle notch** so the blade sits deeper, and a
  retention pin hole (1/8" by default) through the choil.

### Placing work and running jobs

- **Placement**: spot flashes to mark positions on the material, **Frame**, two-point alignment to
  match the design to material already on the bed, a reference photo layer, and a measure tool to
  scale it.
- **Preview**: draws the toolpaths the G-code really makes, brighter for more power, with an
  optional travel overlay. Drag the slider through the job to see what burns when, or press Play
  (1× to 500×).
- **Running jobs**: time-left estimate, pause and resume, **Next shape** to skip the rest of the
  shape that's burning, and **Save & stop for later**, which can be resumed after a power-off (it
  makes you home first so the rest lands in the right place).
- **Alarms**: an `ALARM` from GRBL (a limit switch, for example) stops the job straight away, and
  you have to home before running anything else.
- **Machine settings** (bed size, max power, jog, spots, alignment points) are stored by the server,
  so every browser sees the same ones.
- **Console dashboard**: a live view of the laser, the job and the head position in the terminal
  running the server.

## DXF files

LaserForge reads ASCII DXF files from CAD programs such as Fusion 360, AutoCAD, Inkscape or
LightBurn, at their real size:

- Lines, polylines (including rounded corners), circles, arcs, ellipses, splines and blocks are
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
| `docs/` | The screenshots in this README. |

There's no build step: the scripts are plain files that share their top-level names, so edit and
reload.

## Tests

The `tests/` folder has browser tests that run against a simulated GRBL laser, plus server tests.
They run automatically on GitHub for every pull request and every change to main. See
[tests/README.md](tests/README.md).

## Files LaserForge creates

These are next to the server (or in `--data`) and are not part of the repo:

- `laserforge.db`: the material library and machine settings
- `laserforge_saved_job.json`: a job saved with **Save & stop for later**
- `laserforge_access.json`: the `--lan` access code

## Status

LaserForge grows when its own shop needs something, so features come and go at that pace. Bug
reports are welcome as GitHub issues, but there's no promise of support or of a fix.

## Licenses

LaserForge is MIT licensed (see `LICENSE`). The bundled libraries in `vendor/` keep their own
licenses, in `vendor/licenses/`: React and opentype.js (MIT), htm (Apache 2.0), Clipper (Boost
Software License 1.0), qrcode-generator (MIT), three.js (MIT), and the fonts from Fontsource (SIL
Open Font License 1.1).
