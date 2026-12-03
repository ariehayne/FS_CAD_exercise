# Test files

`external/` holds real DXF files from open-source CAD projects, downloaded by
`scripts/fetch_fixtures.sh` at pinned commits. `generated/` holds files we make
ourselves with `scripts/make_fixtures.py` (Hebrew, mixed languages, edge cases).
Files are stored byte-for-byte as downloaded (`.gitattributes` disables line-ending changes).
Each `external/<source>/` folder also holds that project's license file(s) from the same commit.

| Source | Commit | License |
|---|---|---|
| [mozman/ezdxf](https://github.com/mozman/ezdxf/tree/05e31ac97b297ed9295625bf67dea70e40b7e68f/examples_dxf) `examples_dxf/` | `05e31ac` | MIT |
| [qcad/qcad](https://github.com/qcad/qcad/tree/af1d1fa6c70fc41cf981da0f2114814c2d2c1310/examples) `examples/` | `af1d1fa` | GPLv3 (see note) |
| [zecruel/CadZinho](https://github.com/zecruel/CadZinho/tree/7d95da3826963f38028943208e04764f4d476468/samples) `samples/` | `7d95da3` | MIT |

QCAD note: its `LICENSE.txt` puts the QCAD sources under GPLv3 and lists separate licenses for
fonts, icons and libraries, but does not name `examples/`. We treat the examples as covered by the
repository's GPLv3 and ship `LICENSE.txt` and `gpl-3.0.txt` with them. They are used only as test data.

## What each file is for

| Task | Files (from the exercise) | Extra files we added |
|---|---|---|
| Text: fonts, alignment, rotation | ezdxf `text_alignments`, `text_fonts`, `text_oblique_rotate` | ezdxf `text` (R2018, CRLF), `caret_encoding` (`^J`-style escapes), `text_negative_extrusion` (mirrored TEXT, extrusion 0,0,-1) |
| MTEXT formatting | ezdxf `mtext_complex_inline_codes`, `mtext_columns_R2018` | ezdxf `mtext_columns_R2000` |
| Writing systems | CadZinho `script_world`, `shx_fonts` | generated Hebrew and mixed-language files |
| Lineweights | ezdxf `valid_lineweights`, QCAD `lineweights` | |
| Line patterns | QCAD `linetypes`, CadZinho `cmplx_ltypes` | |
| Dimensions | CadZinho `linear_dim`, `dim_angular`, ezdxf `dimension_in_block` | ezdxf `dimension_in_nested_blocks` |
| Blocks (bonus) | ezdxf `insert_bricscad_level_1`, `multi_insert_with_attribs` | |
| Real drawings | QCAD `bracket`, `flange`, CadZinho `gears` | QCAD `entities`, `example00`, `example01`, `projection`, `calibration`; CadZinho `title_a1`, `ortho_iso`, `logo` |
| Odd files | ezdxf `uncommon`, `circle_radius_le_0` | ezdxf `Minimal_DXF_AC1009` (smallest R12 file: only an empty ENTITIES section), `Minimal_DXF_AC1021` |

Line endings: CRLF in QCAD `bracket`, `flange`, `calibration`, CadZinho `dim_angular`,
`script_world`, ezdxf `text`; LF everywhere else.

## Generated files (`generated/`)

Made by `.venv/bin/python scripts/make_fixtures.py` (ezdxf pinned in `scripts/requirements.txt`).
Output is deterministic: fixed dates and GUIDs, and a fixed `PYTHONHASHSEED` (ezdxf's CLASSES order
depends on it), so re-running gives identical bytes.
Every sample appears as TEXT (left) and MTEXT (right), with a red cross at each insertion point.

| File | What it tests |
|---|---|
| `hebrew_basic.dxf` | Hebrew alone, including geresh/gershayim (`ממ״ד`) |
| `hebrew_mixed.dxf` | Hebrew with numbers, Latin, units, dates, negatives, parentheses, quotes |
| `hebrew_mtext_format.dxf` | Hebrew with `\P`, `\H`, bold/italic `\f…\|b1\|i0`/`\|b0\|i1`/`\|b1\|i1`, standard codes a renderer may ignore (`\C \L \Q \T \W`), codes that do not exist (`\Z5;`, `\Kfoo;`), stacked fractions; all 72/73 TEXT alignments; ALIGNED/FIT; rotation fan |
| `hebrew_r2000_cp1255.dxf` | R2000 file in the Windows Hebrew code page (`$DWGCODEPAGE = ANSI_1255`), **not UTF-8**; the diameter sign appears as `%%c` and as the escape `\U+2300` |
| `multilang_mixed.dxf` | Hebrew + Arabic + Latin on one line, Cyrillic, Greek, CJK, Devanagari, Thai, emoji, technical symbols |
| `missing_font.dxf` | STYLE entries pointing at TTF/SHX fonts that do not exist (fallback + "missing fonts" list) |
| `edge_cases.dxf` | Deliberately damaged: 999 comments, LINE without handle, non-numeric coordinate, zero and negative radius, unknown entity type, right-padded group codes (`0  `); plus unsupported types (LWPOLYLINE, SPLINE, ELLIPSE, HATCH, POINT, INSERT). ezdxf itself refuses this file. |
| `dimensions.dxf`, `dimensions_r12.dxf` | A small part with a dimension of every type (linear, rotated, aligned, radius, diameter; angular in R2018 only), each on the part's own points, with ezdxf's rendered `*D` blocks; in R2018 and R12 |
| `far_from_origin.dxf` | A part 10,000,000 mm from the origin (`$INSUNITS` mm) with a 1 mm square, 0.1 mm ticks, a 0.5 mm circle, 0.25 mm text, a 1 mm dimension, a grid of 0.1 mm pins (one block inserted 44 times, drawn as instances) and a dashed line: zoom until 1 mm fills the screen, with no shaking or drift |
