#!/usr/bin/env bash
# Downloads the external DXF test files into fixtures/external/<source>/.
# Each source is pinned to one commit so the bytes never change under the tests.
# The files are committed to the repo; run this only to re-create them.
set -euo pipefail
cd "$(dirname "$0")/.."

EZDXF_REPO="https://raw.githubusercontent.com/mozman/ezdxf/05e31ac97b297ed9295625bf67dea70e40b7e68f"
QCAD_REPO="https://raw.githubusercontent.com/qcad/qcad/af1d1fa6c70fc41cf981da0f2114814c2d2c1310"
CADZINHO_REPO="https://raw.githubusercontent.com/zecruel/CadZinho/7d95da3826963f38028943208e04764f4d476468"
EZDXF="$EZDXF_REPO/examples_dxf"
QCAD="$QCAD_REPO/examples"
CADZINHO="$CADZINHO_REPO/samples"

fetch() { # fetch <dest-dir> <base-url> <file>...
  local dir="fixtures/external/$1" base="$2"; shift 2
  mkdir -p "$dir"
  for f in "$@"; do
    curl -fsSL "$base/$f" -o "$dir/$f"
    echo "  $dir/$f"
  done
}

# Each source's license text travels with its files.
fetch ezdxf "$EZDXF_REPO" LICENSE
fetch qcad "$QCAD_REPO" LICENSE.txt gpl-3.0.txt
fetch cadzinho "$CADZINHO_REPO" LICENSE

echo "ezdxf (MIT)"
fetch ezdxf "$EZDXF" \
  text_alignments.dxf text_fonts.dxf text_oblique_rotate.dxf \
  mtext_complex_inline_codes.dxf mtext_columns_R2018.dxf \
  valid_lineweights.dxf dimension_in_block.dxf \
  insert_bricscad_level_1.dxf multi_insert_with_attribs.dxf \
  uncommon.dxf circle_radius_le_0.dxf \
  Minimal_DXF_AC1009.dxf Minimal_DXF_AC1021.dxf text.dxf caret_encoding.dxf \
  mtext_columns_R2000.dxf dimension_in_nested_blocks.dxf text_negative_extrusion.dxf

echo "QCAD (GPLv3)"
fetch qcad "$QCAD" \
  lineweights.dxf linetypes.dxf bracket.dxf flange.dxf \
  entities.dxf example00.dxf example01.dxf projection.dxf calibration.dxf

echo "CadZinho (MIT)"
fetch cadzinho "$CADZINHO" \
  script_world.dxf shx_fonts.dxf cmplx_ltypes.dxf \
  linear_dim.dxf dim_angular.dxf gears.dxf \
  title_a1.dxf ortho_iso.dxf logo.dxf
