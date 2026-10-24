"""Convert a LightBurn material library (.clb) into a LaserForge preset file (.json)."""
import json, re, sys
import xml.etree.ElementTree as ET

FIXES = {"Bassword": "Basswood", "Ingraving": "Engraving"}  # typos in the source library

def fix(t):
    for a, b in FIXES.items():
        t = t.replace(a, b)
    return t

def val(cs, tag, default=None, cast=float):
    el = cs.find(tag)
    return cast(el.get("Value")) if el is not None else default

def convert(path):
    root = ET.parse(path).getroot()
    presets, warnings = [], []
    for mat in root.iter("Material"):
        mname = fix(mat.get("name", "").strip())
        for entry in mat.iter("Entry"):
            desc = fix(entry.get("Desc", "").strip())
            thick = float(entry.get("Thickness", "-1"))
            for cs in entry.iter("CutSetting"):
                kind = cs.get("type")
                op = {"Cut": "line", "Scan": "fill", "Image": "image"}.get(kind)
                label = f"{mname}{f' {thick:g}mm' if thick > 0 else ''} › {desc}"
                if not op:
                    warnings.append(f"Skipped {label}: LightBurn mode '{kind}' has no LaserForge equivalent")
                    continue
                speed_mms = val(cs, "speed", 100.0)          # .clb always stores mm/s
                passes = val(cs, "numPasses", 1, int)
                p = {"material": mname, "thickness": thick if thick > 0 else 0, "title": desc, "op": op,
                     "speed": round(speed_mms * 60),          # LaserForge uses mm/min
                     "power": val(cs, "maxPower", 0.0),
                     "passes": passes}
                interval = val(cs, "interval", 0.1)
                if op == "fill":
                    p["interval"] = interval
                if op == "image":
                    p["lpmm"] = round(1 / interval, 1)
                    p["dither"] = "floyd"
                    p["minPower"] = val(cs, "minPower", 0.0)
                notes = [f"From LightBurn: {speed_mms:g} mm/s"]
                # The settings are authoritative: rewrite any pass count in the name to match them.
                fixed = re.sub(r"\d+\s*Pass(es)?", f"{passes} Pass{'' if passes == 1 else 'es'}", desc)
                if fixed != desc:
                    warnings.append(f"Renamed to match the setting: {label}  ->  {fixed}")
                    p["title"] = fixed
                dm = val(cs, "ditherMode", None, str)
                if op == "image" and dm and dm != "floyd":
                    notes.append(f"LightBurn dither was {dm}, using Floyd–Steinberg")
                p["notes"] = "; ".join(notes)
                presets.append(p)
    return {"app": "LaserForge", "version": 2, "source": root.get("DisplayName", ""), "presets": presets}, warnings

if __name__ == "__main__":
    data, warnings = convert(sys.argv[1])
    out = sys.argv[2] if len(sys.argv) > 2 else "laserforge-materials.json"
    with open(out, "w", encoding="utf-8") as f:
        json.dump(data, f, indent=2, ensure_ascii=False)
    print(f"Wrote {len(data['presets'])} presets to {out}")
    for w in warnings:
        print("  !", w)
