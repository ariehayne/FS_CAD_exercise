"""Generate our own DXF test files into fixtures/generated/.

Run:  .venv/bin/python scripts/make_fixtures.py

Every text sample is written twice, as TEXT (left column) and MTEXT (right
column), with a small cross on layer MARKERS at each insertion point so you
can check alignment by eye. Output is deterministic: ezdxf is told to write
fixed dates and GUIDs, and the script re-runs itself with PYTHONHASHSEED=0
because ezdxf's CLASSES section order depends on Python's string hashing.
"""

from __future__ import annotations

import os
import re
import sys
from pathlib import Path

import ezdxf
from ezdxf.enums import MTextEntityAlignment, TextEntityAlignment

ezdxf.options.write_fixed_meta_data_for_testing = True

if __name__ == "__main__" and os.environ.get("PYTHONHASHSEED") != "0":
    os.execve(sys.executable, [sys.executable, *sys.argv], {**os.environ, "PYTHONHASHSEED": "0"})

OUT = Path(__file__).resolve().parent.parent / "fixtures" / "generated"

TEXT_X, MTEXT_X, ROW = 0.0, 120.0, 12.0
HEIGHT = 3.5


def new_doc(version: str = "R2018"):
    doc = ezdxf.new(version, setup=True)
    doc.layers.add("TEXT", color=7)
    doc.layers.add("MTEXT", color=3)
    doc.layers.add("MARKERS", color=1)
    # arial.ttf has Hebrew and Arabic glyphs on Windows/macOS.
    doc.styles.add("HEBREW", font="arial.ttf")
    return doc


def marker(msp, x: float, y: float, size: float = 1.0) -> None:
    msp.add_line((x - size, y), (x + size, y), dxfattribs={"layer": "MARKERS"})
    msp.add_line((x, y - size), (x, y + size), dxfattribs={"layer": "MARKERS"})


def add_pair(msp, row: int, text: str, mtext: str | None = None, style: str = "HEBREW") -> None:
    """One sample as TEXT and as MTEXT on the same row."""
    y = -row * ROW
    msp.add_text(text, height=HEIGHT, dxfattribs={"layer": "TEXT", "style": style}).set_placement(
        (TEXT_X, y)
    )
    marker(msp, TEXT_X, y)
    msp.add_mtext(
        mtext if mtext is not None else text,
        dxfattribs={"layer": "MTEXT", "style": style, "char_height": HEIGHT, "width": 100},
    ).set_location((MTEXT_X, y), attachment_point=MTextEntityAlignment.BOTTOM_LEFT)
    marker(msp, MTEXT_X, y)


def save(doc, name: str) -> Path:
    OUT.mkdir(parents=True, exist_ok=True)
    path = OUT / name
    doc.saveas(path)
    print(f"  {path.relative_to(OUT.parent.parent)}")
    return path


# --- Hebrew -------------------------------------------------------------------

def hebrew_basic() -> None:
    doc = new_doc()
    msp = doc.modelspace()
    for i, s in enumerate(["שלום עולם", "תוכנית קומה", "חתך א-א", "פרט מספר", "ממ״ד"]):
        add_pair(msp, i, s)
    save(doc, "hebrew_basic.dxf")


HEBREW_MIXED = [
    "קומה 3 – Level 3",
    "חדר 12",
    "שטח: 25.5 מ״ר",
    "קוטר Ø50 מ״מ",
    "גובה -1.20 מ׳",
    "(הערה) Note: see detail 4",
    "תאריך 2026-12-03",
    "טלפון 03-1234567",
    "מידות 120x80 ס״מ",
    "ABC שלום 123 xyz",
    'פריט "A-12" במלאי',
    "1. סעיף ראשון",
]


def hebrew_mixed() -> None:
    doc = new_doc()
    msp = doc.modelspace()
    for i, s in enumerate(HEBREW_MIXED):
        add_pair(msp, i, s)
    save(doc, "hebrew_mixed.dxf")


def hebrew_mtext_format() -> None:
    """Hebrew with MTEXT inline codes, plus TEXT alignment and rotation."""
    doc = new_doc()
    msp = doc.modelspace()
    samples = [
        # (plain TEXT version, MTEXT version with codes)
        ("שורה ראשונה / שורה שנייה", r"שורה ראשונה\Pשורה שנייה\Pשורה 3 – Line 3"),
        ("כותרת גדולה", r"{\H2x;כותרת גדולה}\Pטקסט רגיל"),
        ("מודגש ונטוי", r"{\fArial|b1|i0|c177|p34;מודגש} רגיל {\fArial|b0|i1|c177|p34;נטוי}"
                        r" {\fArial|b1|i1|c177|p34;מודגש ונטוי}"),
        # Standard codes a renderer may choose to ignore: colour, underline,
        # oblique, tracking, width. None of them may show up as raw text.
        ("קודים רגילים", r"\C1;אדום\C256; \Lקו תחתון\l \Q15;נטייה \T1.5;רווח \W0.8;צר"),
        # Codes that do not exist in MTEXT at all; they must be hidden too.
        ("קודים לא מוכרים", r"לפני \Z5;אחרי \Kfoo;סוף 123"),
        ("שבר 1/2", r"שבר \S1/2; ו-\S3#4; מ״מ"),
        ("גובה מוחלט", r"{\H5;גבוה} {\H2;נמוך} Mixed 123"),
    ]
    for i, (text, mtext) in enumerate(samples):
        add_pair(msp, i, text, mtext)

    # TEXT alignment grid: every (72, 73) combination, Hebrew mixed with numbers.
    base_y = -(len(samples) + 2) * ROW
    aligns = [
        TextEntityAlignment.LEFT, TextEntityAlignment.CENTER, TextEntityAlignment.RIGHT,
        TextEntityAlignment.BOTTOM_LEFT, TextEntityAlignment.BOTTOM_CENTER, TextEntityAlignment.BOTTOM_RIGHT,
        TextEntityAlignment.MIDDLE_LEFT, TextEntityAlignment.MIDDLE_CENTER, TextEntityAlignment.MIDDLE_RIGHT,
        TextEntityAlignment.TOP_LEFT, TextEntityAlignment.TOP_CENTER, TextEntityAlignment.TOP_RIGHT,
        TextEntityAlignment.MIDDLE,
    ]
    for i, a in enumerate(aligns):
        x, y = (i % 3) * 70.0, base_y - (i // 3) * ROW
        msp.add_text(f"יישור {a.name} 1", height=HEIGHT,
                     dxfattribs={"layer": "TEXT", "style": "HEBREW"}).set_placement((x, y), align=a)
        marker(msp, x, y)
    # ALIGNED and FIT need two points.
    y = base_y - 5 * ROW
    msp.add_text("מיושר ALIGNED", height=HEIGHT, dxfattribs={"layer": "TEXT", "style": "HEBREW"}).set_placement(
        (0, y), (60, y), align=TextEntityAlignment.ALIGNED)
    msp.add_text("מותאם FIT", height=HEIGHT, dxfattribs={"layer": "TEXT", "style": "HEBREW"}).set_placement(
        (80, y), (160, y), align=TextEntityAlignment.FIT)
    for mx in (0, 60, 80, 160):
        marker(msp, mx, y)

    # Rotation fan around one point, TEXT and MTEXT.
    cx, cy = 60.0, base_y - 12 * ROW
    for angle in range(0, 360, 45):
        msp.add_text(f"   סיבוב {angle}°", height=2.5, rotation=angle,
                     dxfattribs={"layer": "TEXT", "style": "HEBREW"}).set_placement((cx, cy))
        msp.add_mtext(f"   מסובב {angle}°", dxfattribs={
            "layer": "MTEXT", "style": "HEBREW", "char_height": 2.5, "rotation": angle,
            "insert": (cx + 120, cy), "attachment_point": 4})
    marker(msp, cx, cy)
    marker(msp, cx + 120, cy)
    save(doc, "hebrew_mtext_format.dxf")


def hebrew_r2000_cp1255() -> None:
    """Older DXF (R2000) stored in the Windows Hebrew code page, not UTF-8.

    Before R2007, DXF text is in the code page named by $DWGCODEPAGE. Real
    Israeli drawings often use ANSI_1255. A character missing from cp1255
    must be written as a \\U+XXXX escape. ezdxf does that only for code
    points above U+00FF (it writes Python-style \\xNN below that, which is
    not DXF), so this file avoids such characters: the diameter sign is
    given as the AutoCAD code %%c and as U+2300, which becomes \\U+2300.
    """
    doc = new_doc("R2000")
    doc.encoding = "cp1255"
    msp = doc.modelspace()
    for i, s in enumerate(["שלום עולם", "קומה 3 – Level 3", "שטח: 25.5 מ״ר", "%%c50 קוטר ⌀50"]):
        add_pair(msp, i, s)
    save(doc, "hebrew_r2000_cp1255.dxf")


# --- Other writing systems ---------------------------------------------------

MULTILANG = [
    "שלום سلام Hello 123",          # two RTL scripts + Latin + digits
    "مرحبا بالعالم 2026",            # Arabic with digits
    "Привет мир / שלום",              # Cyrillic + Hebrew
    "Γειά σου κόσμε α=30°",           # Greek with symbols
    "你好世界 drawing 图纸",            # Chinese + Latin
    "こんにちは世界 カタカナ",            # Japanese
    "안녕하세요 세계",                    # Korean
    "नमस्ते दुनिया",                    # Devanagari (combining marks)
    "สวัสดีชาวโลก",                    # Thai (no spaces, stacked marks)
    "Done ✅ 🚀 → ±0.05 ⌀12",          # emoji and technical symbols
    "קומה 3 – طابق 3 – Level 3 – 第3层",  # four scripts on one line
]


def multilang_mixed() -> None:
    doc = new_doc()
    msp = doc.modelspace()
    for i, s in enumerate(MULTILANG):
        add_pair(msp, i, s)
    save(doc, "multilang_mixed.dxf")


# --- Fonts --------------------------------------------------------------------

def missing_font() -> None:
    """STYLE entries pointing at fonts nobody has, next to ones that exist."""
    doc = new_doc()
    doc.styles.add("GONE_TTF", font="NoSuchFont-Regular.ttf")
    doc.styles.add("GONE_SHX", font="missing_font.shx")
    doc.styles.add("GONE_HEB", font="DavidMissing.ttf")
    doc.styles.add("OK_ARIAL", font="arial.ttf")
    msp = doc.modelspace()
    rows = [
        ("GONE_TTF", "Missing TTF font – fallback"),
        ("GONE_SHX", "Missing SHX font – fallback"),
        ("GONE_HEB", "גופן חסר – עברית בגופן חלופי 123"),
        ("OK_ARIAL", "Arial is present / ארייל קיים"),
    ]
    for i, (style, s) in enumerate(rows):
        add_pair(msp, i, s, style=style)
    save(doc, "missing_font.dxf")


# --- Edge cases ---------------------------------------------------------------

def edge_cases() -> None:
    """Valid entities first, then hand-made damage applied to the DXF text.

    Every change below is something a parser must survive. Each one is
    asserted to apply exactly once so the file stays what this docstring says.
      1. 999 comments at the top and between entities.
      2. A LINE with its handle (code 5) removed.
      3. A CIRCLE whose X value is not a number.
      4. A CIRCLE with radius 0 and one with a negative radius.
      5. An unknown entity type (MY_CUSTOM_ENTITY).
      6. A LINE whose group codes are right-padded ("0  " instead of "  0").
    Unsupported but valid types (LWPOLYLINE, SPLINE, ELLIPSE, HATCH, POINT,
    INSERT) must be skipped by our parser and survive save unchanged.
    """
    doc = new_doc()
    msp = doc.modelspace()
    no_handle = msp.add_line((0, 0), (50, 0))
    bad_number = msp.add_circle((10, 20), 5)
    zero_r = msp.add_circle((30, 20), 1)
    neg_r = msp.add_circle((50, 20), 1)
    padded = msp.add_line((0, 40), (50, 40))
    msp.add_arc((80, 0), 10, 0, 90)
    msp.add_text("Edge cases / מקרי קצה", height=HEIGHT).set_placement((0, 60))
    msp.add_lwpolyline([(0, 80), (20, 90), (40, 80)])
    msp.add_spline([(60, 80), (70, 95), (80, 80), (90, 95)])
    msp.add_ellipse((120, 20), major_axis=(15, 0), ratio=0.5)
    msp.add_point((120, 50))
    hatch = msp.add_hatch(color=2)
    hatch.paths.add_polyline_path([(100, 60), (120, 60), (120, 75), (100, 75)])
    blk = doc.blocks.new("BOX")
    blk.add_lwpolyline([(0, 0), (5, 0), (5, 5), (0, 5)], close=True)
    msp.add_blockref("BOX", (140, 60))

    OUT.mkdir(parents=True, exist_ok=True)
    path = OUT / "edge_cases.dxf"
    doc.saveas(path)
    s = path.read_text(encoding="utf-8")

    def once(pattern: str, repl: str) -> None:
        nonlocal s
        s, n = re.subn(pattern, repl, s, count=1, flags=re.M)
        assert n == 1, f"edit did not apply: {pattern!r}"

    def head(kind: str, handle: str) -> str:
        return rf"^  0\n{kind}\n  5\n{handle}\n"

    once(r"\A", "999\nedge_cases.dxf: hand-made damage for parser tests\n")
    once(head("LINE", no_handle.dxf.handle), "  0\nLINE\n")
    once(rf"({head('CIRCLE', bad_number.dxf.handle)}(?:.*\n)*? 10\n)[^\n]*\n", r"\g<1>not-a-number\n")
    once(rf"({head('CIRCLE', zero_r.dxf.handle)}(?:.*\n)*? 40\n)[^\n]*\n", r"\g<1>0.0\n")
    once(rf"({head('CIRCLE', neg_r.dxf.handle)}(?:.*\n)*? 40\n)[^\n]*\n", r"\g<1>-2.5\n")
    once(head("ARC", r"[0-9A-F]+"), "999\ncomment between entities\n\\g<0>")
    once(r"^  0\nENDSEC\n(?=  0\nSECTION\n  2\nOBJECTS)",
         "  0\nMY_CUSTOM_ENTITY\n  5\nFFF0\n  8\n0\n 10\n1.0\n 20\n2.0\n1000\ncustom payload\n  0\nENDSEC\n")
    # Rewrite the padded LINE's group codes as "0  " style (left-aligned, trailing spaces).
    m = re.search(rf"{head('LINE', padded.dxf.handle)}(?:.*\n)*?(?=  0\n)", s, flags=re.M)
    assert m, "padded LINE not found"
    lines = m.group(0).split("\n")
    lines = [ln.strip().ljust(3) if i % 2 == 0 else ln for i, ln in enumerate(lines[:-1])] + [""]
    s = s[: m.start()] + "\n".join(lines) + s[m.end():]

    path.write_text(s, encoding="utf-8", newline="\n")
    print(f"  {path.relative_to(OUT.parent.parent)}")


# --- Dimensions ---------------------------------------------------------------


def dimensions_doc(version: str):
    """A small part with a dimension of every type, each placed on the part's own points, so
    the measured points coincide with line ends and circle centers (associativity is inferred
    from that). ezdxf renders each dimension's *D block."""
    doc = ezdxf.new(version, setup=True)
    doc.layers.add("PART", color=7)
    doc.layers.add("DIMS", color=3)
    doc.dimstyles.new("ISO25", dxfattribs={
        "dimtad": 1, "dimasz": 2.5, "dimtxt": 2.5, "dimdec": 2, "dimgap": 0.625,
        "dimexo": 0.625, "dimexe": 1.25, "dimzin": 8, "dimdsep": ord("."), "dimtih": 0,
        "dimtoh": 0, "dimadec": 1, "dimblk": "",
    })
    doc.header["$DIMSTYLE"] = "ISO25"
    msp = doc.modelspace()
    part = {"layer": "PART"}
    outline = [(0, 0), (100, 0), (100, 60), (40, 80), (0, 60), (0, 0)]
    lines = [msp.add_line(a, b, dxfattribs=part) for a, b in zip(outline, outline[1:])]
    msp.add_circle((30, 30), 12, dxfattribs=part)
    msp.add_circle((70, 30), 8, dxfattribs=part)
    msp.add_arc((140, 20), 15, 0, 120, dxfattribs=part)
    dims = {"layer": "DIMS"}
    ds = "ISO25"
    msp.add_linear_dim(base=(50, -15), p1=(0, 0), p2=(100, 0), dimstyle=ds,
                       dxfattribs=dims).render()
    msp.add_linear_dim(base=(115, 30), p1=(100, 0), p2=(100, 60), angle=90, dimstyle=ds,
                       dxfattribs=dims).render()
    msp.add_aligned_dim(p1=(100, 60), p2=(40, 80), distance=10, dimstyle=ds,
                        dxfattribs=dims).render()
    msp.add_linear_dim(base=(-20, 75), p1=(0, 60), p2=(40, 80), angle=30, dimstyle=ds,
                       dxfattribs=dims).render()
    msp.add_linear_dim(base=(50, 50), p1=(30, 30), p2=(70, 30), text="<> typ.", dimstyle=ds,
                       dxfattribs=dims).render()
    msp.add_radius_dim(center=(30, 30), radius=12, angle=135, dimstyle=ds,
                       dxfattribs=dims).render()
    msp.add_diameter_dim(center=(70, 30), radius=8, angle=30, dimstyle=ds,
                         dxfattribs=dims).render()
    msp.add_radius_dim(center=(140, 20), radius=15, angle=60, dimstyle=ds,
                       dxfattribs=dims).render()
    if version != "R12":
        msp.add_angular_dim_2l(base=(30, 75), line1=((100, 60), (40, 80)),
                               line2=((40, 80), (0, 60)), dimstyle=ds, dxfattribs=dims).render()
        msp.add_angular_dim_3p(base=(140, 45), center=(140, 20), p1=(155, 20), p2=(132.5, 33),
                               dimstyle=ds, dxfattribs=dims).render()
    assert len(lines) == 5
    return doc


def dimensions() -> None:
    save(dimensions_doc("R2018"), "dimensions.dxf")
    save(dimensions_doc("R12"), "dimensions_r12.dxf")


# --- Far from the origin -------------------------------------------------------


FAR = 10_000_000.0


def far_from_origin() -> None:
    """A small part 10,000,000 mm from the origin, to zoom in until 1 mm fills the screen: a
    1 mm square with 0.1 mm ticks, a 0.5 mm circle, 0.25 mm text, a 1 mm dimension, 0.1 mm
    pins and a dashed line. In single precision (what a GPU uses) 10,000,000 has steps of 1,
    so all of this would shake or collapse unless the viewer works relative to a point near
    the drawing."""
    doc = ezdxf.new("R2018", setup=True)
    doc.header["$INSUNITS"] = 4  # millimetres
    doc.layers.add("PART", color=7)
    doc.layers.add("FINE", color=4)
    doc.layers.add("DIMS", color=3)
    msp = doc.modelspace()

    def at(x: float, y: float) -> tuple[float, float]:
        return (FAR + x, FAR + y)

    part = {"layer": "PART"}
    outline = [(0, 0), (40, 0), (40, 20), (0, 20), (0, 0)]
    for a, b in zip(outline, outline[1:]):
        msp.add_line(at(*a), at(*b), dxfattribs=part)
    msp.add_circle(at(10, 10), 4, dxfattribs=part)
    fine = {"layer": "FINE"}
    square = [(30, 8), (31, 8), (31, 9), (30, 9), (30, 8)]
    for a, b in zip(square, square[1:]):
        msp.add_line(at(*a), at(*b), dxfattribs=fine)
    for i in range(11):  # 0.1 mm ticks along the square's bottom edge, every fifth longer
        x = 30 + i / 10
        msp.add_line(at(x, 7.8), at(x, 7.6 if i % 5 else 7.4), dxfattribs=fine)
    msp.add_circle(at(30.5, 8.5), 0.25, dxfattribs=fine)
    # A grid of pins 0.1 mm apart below the ticks: one block inserted 44 times, enough
    # for the viewer to draw it as instances (a transform per insert) rather than flatten it.
    pin = doc.blocks.new("PIN")
    pin.add_circle((0, 0), 0.03)
    pin.add_line((-0.04, 0), (0.04, 0))
    pin.add_line((0, -0.04), (0, 0.04))
    for row in range(4):
        for i in range(11):
            msp.add_blockref("PIN", at(30 + i / 10, 7.2 - row / 10), dxfattribs=fine)
    msp.add_line(at(0, -2), at(40, -2), dxfattribs={"layer": "PART", "linetype": "DASHED"})
    msp.add_text("1 mm", height=0.25, dxfattribs=fine).set_placement(at(30, 9.2))
    msp.add_text("10,000,000 mm from the origin", height=2,
                 dxfattribs=part).set_placement(at(0, 23))
    ds = "Standard"
    dims = {"layer": "DIMS"}
    msp.add_linear_dim(base=at(20, -6), p1=at(0, 0), p2=at(40, 0), dimstyle=ds,
                       dxfattribs=dims).render()
    msp.add_linear_dim(base=at(30.5, 10.5), p1=at(30, 9), p2=at(31, 9), dimstyle=ds,
                       override={"dimtxt": 0.2, "dimasz": 0.15, "dimexo": 0.05,
                                 "dimexe": 0.1, "dimgap": 0.05, "dimdec": 2},
                       dxfattribs=dims).render()
    save(doc, "far_from_origin.dxf")


if __name__ == "__main__":
    print("Generating fixtures (ezdxf", ezdxf.__version__ + ")")
    hebrew_basic()
    hebrew_mixed()
    hebrew_mtext_format()
    hebrew_r2000_cp1255()
    multilang_mixed()
    missing_font()
    edge_cases()
    dimensions()
    far_from_origin()
