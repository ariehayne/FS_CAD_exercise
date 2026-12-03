"""Record what ezdxf (the reference DXF library) sees in every test file.

Run:  .venv/bin/python scripts/check_fixtures.py

Writes fixtures/expected/<source>/<name>.json. Our own TypeScript parser is
tested against these files, so ezdxf acts as an independent second opinion:
  - sha256 and size: the test file's bytes have not been changed (for example
    by a git line-ending conversion), which the round-trip tests rely on;
  - the handle, type and layer of every supported model-space entity, and
    its main properties (points, radius, angles, text, alignment, ...), as
    ezdxf reads them from the file (DXF attribute names, raw values);
  - the LAYER table (lineweight, linetype) and STYLE table (font).
If ezdxf cannot load a whole document (it crashes on 8 of the 9 CadZinho
files because they have no "Normal" plot style), the ENTITIES section is read
with ezdxf's streaming reader (iterdxf) instead, and the tables are left out
("reader": "iterdxf"). That includes script_world and shx_fonts, so their
LAYER/STYLE expectations have to come from hand-written tests. Files neither reader can read (edge_cases.dxf, on
purpose) are recorded as "readable": false; their expectations are written by
hand in the tests.
"""

from __future__ import annotations

import hashlib
import json
from pathlib import Path

from ezdxf import recover
from ezdxf.addons import iterdxf

ROOT = Path(__file__).resolve().parent.parent
FIXTURES = ROOT / "fixtures"
EXPECTED = FIXTURES / "expected"
SUPPORTED = ("LINE", "CIRCLE", "ARC", "TEXT", "MTEXT", "DIMENSION")

# DXF attributes recorded per type, when the file sets them.
COMMON = ("linetype", "lineweight")
PROPS = {
    "LINE": ("start", "end"),
    "CIRCLE": ("center", "radius"),
    "ARC": ("center", "radius", "start_angle", "end_angle"),
    "TEXT": ("insert", "align_point", "height", "rotation", "text", "style", "halign", "valign", "width"),
    "MTEXT": ("insert", "char_height", "width", "attachment_point", "style", "rotation"),
    "DIMENSION": ("dimtype", "defpoint", "text_midpoint", "defpoint2", "defpoint3", "defpoint4", "text", "geometry"),
}


def entity_info(e) -> dict:
    info = {"handle": e.dxf.handle, "type": e.dxftype(), "layer": e.dxf.layer}
    props = {}
    for name in COMMON + PROPS[e.dxftype()]:
        if not e.dxf.hasattr(name):
            continue
        v = e.dxf.get(name)
        props[name] = [v[0], v[1]] if hasattr(v, "x") else v
    if e.dxftype() == "MTEXT":
        props["text"] = e.text  # all 3-code chunks plus the 1 code, joined
    info["props"] = props
    return info


def line_ending(raw: bytes) -> str:
    crlf, lf = raw.count(b"\r\n"), raw.count(b"\n")
    return "CRLF" if crlf == lf else "LF" if crlf == 0 else "MIXED"


def describe(path: Path) -> dict:
    raw = path.read_bytes()
    info: dict = {
        "file": path.relative_to(FIXTURES).as_posix(),
        "sha256": hashlib.sha256(raw).hexdigest(),
        "size": len(raw),
        "lineEnding": line_ending(raw),
    }
    try:
        with open(path, "rb") as f:
            doc, auditor = recover.read(f)
    except Exception as e:  # noqa: BLE001 - any failure means "try the streaming reader"
        return describe_streaming(path, info, f"{type(e).__name__}: {e}")

    msp = doc.modelspace()
    counts: dict[str, int] = {}
    for e in msp:
        counts[e.dxftype()] = counts.get(e.dxftype(), 0) + 1
    info.update(
        readable=True,
        reader="ezdxf",
        dxfversion=doc.dxfversion,
        # R2007+ (AC1021+) files are always UTF-8; $DWGCODEPAGE is only a hint
        # there. Older files are in the code page that $DWGCODEPAGE names.
        encoding="utf-8" if doc.dxfversion >= "AC1021" else doc.encoding,
        dwgCodepage=doc.header.get("$DWGCODEPAGE", ""),
        auditErrors=len(auditor.errors),
        modelspaceCounts=dict(sorted(counts.items())),
        entities=[entity_info(e) for e in msp if e.dxftype() in SUPPORTED],
        layers=[
            {"name": l.dxf.name, "lineweight": l.dxf.get("lineweight", -3), "linetype": l.dxf.get("linetype", "")}
            for l in doc.layers
        ],
        styles=[{"name": s.dxf.name, "font": s.dxf.get("font", "")} for s in doc.styles],
    )
    return info


def describe_streaming(path: Path, info: dict, doc_error: str) -> dict:
    try:
        stream = iterdxf.opendxf(str(path))
        try:
            ents = list(stream.modelspace())
        finally:
            stream.close()
    except Exception as e:  # noqa: BLE001
        info.update(readable=False, error=f"{type(e).__name__}: {e}")
        return info
    counts: dict[str, int] = {}
    for e in ents:
        counts[e.dxftype()] = counts.get(e.dxftype(), 0) + 1
    info.update(
        readable=True,
        reader="iterdxf",
        documentError=doc_error,
        modelspaceCounts=dict(sorted(counts.items())),
        entities=[entity_info(e) for e in ents if e.dxftype() in SUPPORTED],
    )
    return info


def main() -> None:
    files = sorted(p for p in FIXTURES.rglob("*.dxf") if EXPECTED not in p.parents)
    for path in files:
        info = describe(path)
        out = EXPECTED / path.relative_to(FIXTURES).with_suffix(".json")
        out.parent.mkdir(parents=True, exist_ok=True)
        out.write_text(json.dumps(info, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
        status = f"ok ({info['reader']})" if info["readable"] else "UNREADABLE (" + info["error"][:60] + ")"
        n = len(info.get("entities", []))
        print(f"  {info['file']:52} {n:5} supported entities  {status}")


if __name__ == "__main__":
    main()
