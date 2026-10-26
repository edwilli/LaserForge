"""Makes the DXF test files in this folder. Needs ezdxf: pip install ezdxf

    python3 tests/fixtures/make_dxf.py
"""
import math
import os
import ezdxf
from ezdxf import units

HERE = os.path.dirname(os.path.abspath(__file__))

# parts.dxf (mm, R2010): one of each entity LaserForge reads, plus things it should skip.
doc = ezdxf.new("R2010", setup=True)
doc.units = units.MM
msp = doc.modelspace()
# 1. a 40 x 20 rectangle drawn as four separate lines, in a jumbled order and direction
for a, b in [((0, 0), (40, 0)), ((40, 20), (0, 20)), ((40, 0), (40, 20)), ((0, 0), (0, 20))]:
    msp.add_line(a, b)
# 2. a circle, r 5, centre (60, 10)
msp.add_circle((60, 10), 5)
# 3. a slot: two arcs and two lines (closed once joined), 30 long, 10 wide, from x 80
msp.add_line((85, 0), (105, 0)); msp.add_line((105, 10), (85, 10))
msp.add_arc((105, 5), 5, -90, 90); msp.add_arc((85, 5), 5, 90, 270)
# 4. a rounded rectangle as one closed lightweight polyline with bulges (corner radius 3), 30 x 20 at (0, 30)
r, b = 3, math.tan(math.radians(90) / 4)
msp.add_lwpolyline([(r, 30, 0), (30 - r, 30, b), (30, 30 + r, 0), (30, 50 - r, b), (30 - r, 50, 0), (r, 50, b), (0, 50 - r, 0), (0, 30 + r, b)],
                   format="xyb", close=True)
# 5. an ellipse, 20 x 10, centre (50, 40)
msp.add_ellipse((50, 40), major_axis=(10, 0), ratio=0.5)
# 6. an open spline through four points
msp.add_spline([(70, 30), (75, 45), (85, 35), (95, 48)])
# 7. a block (a 6 mm square) placed twice: once plain at (110, 30), once rotated 45 and scaled 2 at (130, 40)
blk = doc.blocks.new("SQ6")
blk.add_lwpolyline([(0, 0), (6, 0), (6, 6), (0, 6)], close=True)
msp.add_blockref("SQ6", (110, 30))
msp.add_blockref("SQ6", (130, 40), dxfattribs={"rotation": 45, "xscale": 2, "yscale": 2})
# 8. an arc drawn upside down (extrusion -Z): mirrored, so it bulges to the left of x 150
msp.add_arc((0, 0), 5, -90, 90, dxfattribs={"extrusion": (0, 0, -1)}).translate(150, 10, 0)
# 9. a quarter circle (radius 10, centre (170, 0)) as an exact rational spline: checks the NURBS maths
msp.add_rational_spline([(180, 0), (180, 10), (170, 10)], [1, math.sqrt(0.5), 1], degree=2, knots=[0, 0, 0, 1, 1, 1])
# things to skip
msp.add_text("SKIP ME", dxfattribs={"height": 3}).set_placement((0, 60))
msp.add_point((1, 1))
doc.saveas(os.path.join(HERE, "parts.dxf"))

# inches.dxf (R2000, in inches): a 2 x 1 inch closed old-style POLYLINE and a 0.5 inch circle
doc = ezdxf.new("R2000")
doc.units = units.IN
msp = doc.modelspace()
msp.add_polyline2d([(0, 0), (2, 0), (2, 1), (0, 1)], close=True)
msp.add_circle((3, 0.5), 0.25)
doc.saveas(os.path.join(HERE, "inches.dxf"))

# old_r12.dxf: an R12 file, which can't say what its units are (read as mm): a 50 x 25 POLYLINE
# with one rounded end (a bulge of 1 is a half circle)
doc = ezdxf.new("R12")
msp = doc.modelspace()
msp.add_polyline2d([(0, 0, 0, 0, 0), (50, 0, 0, 0, 1), (50, 25, 0, 0, 0), (0, 25, 0, 0, 0)], format="xyseb", close=True)
doc.saveas(os.path.join(HERE, "old_r12.dxf"))
