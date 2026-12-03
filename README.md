# Mini CAD Viewer & Editor

Upload a DXF, view it, select and edit entities, add dimensions, and save a
new DXF in which everything not edited is byte for byte as it was.
TypeScript throughout: a Fastify server (`apps/server`), a React app
(`apps/web`), a shared DXF library (`packages/dxf-core`) and a fork of
[dxf-viewer](https://github.com/vagran/dxf-viewer) (`packages/dxf-viewer`).

## How to run

Needs Node 22.12 or later. Then open http://localhost:5173.

```bash
npm install
npm run dev        # server on :3001 and web app on :5173
```

Or with Docker, then open http://localhost:8080 (`PORT=9000` before the
command for another port):

```bash
docker compose up --build
```

Tests (typecheck, lint and about 1,100 tests, on the files in `fixtures/`,
listed in [fixtures/SOURCES.md](fixtures/SOURCES.md)):

```bash
npm run setup:py   # once: Python venv with ezdxf, to reopen saved files
npm run check
```

What the tests check:

- **Reading:** every fixture (LF/CRLF, R12–R2018, code pages, broken
  files) parses with warnings, not crashes, and matches what ezdxf reads.
- **Saving:** an unedited save is byte-identical; after edits, untouched
  bytes stay in order, output is deterministic, and ezdxf audits it clean.
- **Edits:** every command, undo/redo, server history, refused bad edits,
  and dimensions following what they measure.
- **Geometry:** dimension values and layout, picking, snapping, box selection.
- **Viewer and app:** matching handles, Hebrew/Arabic text, MTEXT codes,
  line styles, the API, the drawing tools, 100,000 lines, and a drawing
  10,000,000 mm from the origin.

## Design choices

- **Save splices bytes.** The tokenizer records where each value sits in
  the file; saving rewrites only changed values, cuts deleted entities and
  adds new ones at the end of their section. A test saves every fixture
  unedited and compares bytes.
- **Edits are one list of commands** (`move`, `delete`, `setProp`,
  `moveDimText`, `addDimension`, `addEntity`). The view, undo/redo, the
  history kept on the server and save all come from it, so the same edits
  give the same file. New entities get handles from `$HANDSEED`.
- **One handle rule.** Code 5; without one, or if duplicated, `L<line>`,
  never written to a file. The fork tags what it draws with each entity's
  source line, so the viewer and dxf-core always agree.
- **Dimensions** are laid out by dxf-core, for the screen and for the
  block written on save. They follow any entity whose end, middle or
  center they sit on, also in files from other programs.
- **Picking runs on the CPU** with a grid index and a tolerance in pixels.
- **Far from the origin** the viewer draws relative to a point inside the
  drawing, so a part 10,000,000 mm away zooms to 1 mm across the screen.
- **The fork** ([FORK.md](packages/dxf-viewer/FORK.md)) adds source line
  tags, hiding entities and overlays (edits show without reloading),
  lineweights and dash patterns, and text fixes (alignment, bidi for
  Hebrew and Arabic, MTEXT codes, missing-font fallback).

## What I did not build

- Editing inside a block, and loading a 100 MB file with cancel.
- Only LINE, CIRCLE, ARC, TEXT, MTEXT and DIMENSION are editable; other
  types are drawn and saved untouched.

## Known bugs and limits

- Only one entity is dragged at a time; a box selection can only be
  deleted or moved to a layer.
- Entities with a negative extrusion can only change their layer or text.
- Dimensions: arrows are always closed and filled, DIMCLRD/E/T colors are
  not shown, the text width is estimated, angular and ordinate dimensions
  are not editable, and one placed on an intersection does not follow it.
- MTEXT underline, overline, strike-through and `\A` are not drawn; bold
  and italic are imitated; CJK fonts are not bundled.
- Lines inside instanced blocks are drawn plain.
- One origin for the whole drawing (its first point): a far drawing with a
  stray entity near 0,0 written first loses precision.
- Two tabs editing one drawing are not merged; the second to write is
  asked to reload.
- At 100,000 entities the pick index takes 0.16 s to rebuild after an
  edit ([docs/PERFORMANCE.md](docs/PERFORMANCE.md)).
