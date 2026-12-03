# Test files

`external/` holds real DXF files from open-source CAD projects, downloaded by
`scripts/fetch_fixtures.sh` at pinned commits. `generated/` holds files we make
ourselves with `scripts/make_fixtures.py` (Hebrew, mixed languages, edge cases).
Files are stored byte-for-byte as downloaded (`.gitattributes` disables line-ending changes).

| Source | Commit | License |
|---|---|---|
| [mozman/ezdxf](https://github.com/mozman/ezdxf/tree/05e31ac97b297ed9295625bf67dea70e40b7e68f/examples_dxf) `examples_dxf/` | `05e31ac` | MIT |
| [qcad/qcad](https://github.com/qcad/qcad/tree/af1d1fa6c70fc41cf981da0f2114814c2d2c1310/examples) `examples/` | `af1d1fa` | QCAD Community Edition (GPLv3); see upstream |
| [zecruel/CadZinho](https://github.com/zecruel/CadZinho/tree/7d95da3826963f38028943208e04764f4d476468/samples) `samples/` | `7d95da3` | MIT |

## What each file is for

| Task | Files (from the exercise) | Extra files we added |
|---|---|---|
| Text: fonts, alignment, rotation | ezdxf `text_alignments`, `text_fonts`, `text_oblique_rotate` | ezdxf `text` (R2018, CRLF), `caret_encoding` (`^J`-style escapes) |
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
