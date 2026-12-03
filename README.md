# Mini CAD Viewer & Editor

A browser app to upload a DXF file, view it, select and edit its
entities, add dimensions, and save a new DXF in which everything not
edited stays byte for byte as it was.

TypeScript throughout: a Fastify server, a React app, a shared DXF
library (`packages/dxf-core`), and a fork of
[dxf-viewer](https://github.com/vagran/dxf-viewer) for drawing
(`packages/dxf-viewer`).

## Run it

You need Node 22.12 or later.

```bash
npm install
npm run dev
```

Then open http://localhost:5173. The API runs on port 3001 behind Vite's
`/api` proxy. Uploaded drawings are kept in `apps/server/data/`.

Or with Docker, which serves the app and the API on one port:

```bash
docker compose up --build
```

Then open http://localhost:8080. Prefix the command with `PORT=9000` for
another port. Drawings are kept in a volume.

Tests, typecheck and lint:

```bash
npm run check
```

The Python setup (`npm run setup:py`) is only needed for two things: to
regenerate fixtures (`npm run fixtures:make`), and for the test that
opens saved files in ezdxf, which is skipped without it.

## What it does

- **Upload and store.** The server keeps the original file read-only,
  parses it, and returns its entities (LINE, CIRCLE, ARC, TEXT, MTEXT,
  DIMENSION), layers, styles and warnings. Other entity types are drawn
  but not editable; the page lists how many.
- **View.** Model space with wheel zoom, pan and "Fit to drawing".
  Lineweights and linetypes are drawn, each with a toggle.
- **Text.** TEXT and MTEXT are drawn with bundled Noto fonts:
  - Hebrew and Arabic mixed with Latin and numbers come out in the right
    order;
  - MTEXT formatting codes are applied;
  - fonts the drawing names, and characters no bundled font has, are
    listed.
- **Hover and select.** The pick tolerance is in screen pixels, and text
  is picked by the box it is drawn in.
  - Shift and drag selects with a box: left to right a window, right to
    left a crossing box.
  - Shift and click adds or removes one entity.
- **Edit.** Move by dragging (with snapping), delete, change properties
  in the side panel. Undo/redo with Ctrl+Z / Ctrl+Shift+Z. A reload keeps
  the edits: the server stores the history.
- **Dimensions.**
  - Linear, aligned, radius and diameter dimensions are laid out from
    their style.
  - They follow the geometry they measure, live while you drag it.
  - Their text can be moved or overridden.
  - Toolbar tools add new ones, snapping to ends, middles, centers and
    intersections.
- **Save.** "Save DXF" downloads the original with the edits applied.
  Only the changed values are rewritten; nothing else changes.
- **Large drawings.** 100,000 lines open in 1.5 s, and hover and drag
  stay within a frame. See [docs/PERFORMANCE.md](docs/PERFORMANCE.md).

## Design choices

- **The file is the source of truth.** dxf-core's tokenizer records where
  each group code and value sits in the file, keeping its line endings and
  padding. Saving splices only the changed values into the original
  bytes, removes deleted records, and appends new ones before the end of
  their section. Untouched data is copied as is, so it cannot change. A
  test saves every fixture with no edits and checks the bytes are
  identical.
- **Edits are a list of commands**, `move`, `delete`, `setProp`,
  `moveDimText` and `addDimension`, applied to the parsed original. What
  the editor shows, undo/redo, the history kept on the server, and the
  save request all come from that one list. The same edits always give
  the same file.
- **Handles.** An entity is known by its handle (code 5). One without a
  handle, or with a duplicate, gets `L<line>` from the line it starts on.
  That name is never written to a file. The fork tags everything it draws
  with the source line, so the viewer and dxf-core always agree on which
  entity is which.
- **Showing an edit does not reload the drawing.** The fork can hide an
  entity's part of its GPU buffers. It can also draw entities as an
  overlay, built by the same code that drew the file. An edited entity is
  hidden and drawn again as it is now. Hover and selection are overlays
  too.
- **Dimension associativity is a rule, not stored links.** When an entity
  changes, every dimension point on one of its ends, middle or center
  moves with it. A radius or diameter dimension follows its circle. This
  also works for dimensions in files from other programs.
- **What is shown is what is saved.** dxf-core lays a dimension out once.
  The same layout is drawn in the browser and written as the dimension's
  block when the file is saved.
- **Picking runs on the CPU** in dxf-core, with a grid index, so the
  viewer's GPU buffers never need to be read back.

The fork's changes are listed one by one in
[packages/dxf-viewer/FORK.md](packages/dxf-viewer/FORK.md): source line
tags, hiding and overlays, lineweights and linetypes, text alignment,
bidirectional text and MTEXT codes. Its unchanged import is a commit of
its own, so `git diff` against that commit shows every change.

## Tests

`npm run check` runs about 1,050 tests:

- dxf-core unit tests;
- a round trip over every fixture;
- edits saved and read back, also by ezdxf;
- the fork, checked against dxf-core (source lines, line styles, text
  placement, bidi);
- the server API;
- the web app's logic: history, its sync with the server, the scene,
  the tools;
- a 100,000-line performance test.

The fixtures (`fixtures/`) are real files from ezdxf, QCAD and CadZinho,
listed with their licenses in
[fixtures/SOURCES.md](fixtures/SOURCES.md), plus generated ones: Hebrew,
mixed scripts, missing fonts, edge cases and dimensions.

## Not built, and known limitations

- **Editing.**
  - Only LINE, CIRCLE, ARC, TEXT, MTEXT and DIMENSION can be edited.
    Polylines, hatches, blocks (INSERT) and others are drawn, not edited.
  - Entities in an OCS (a negative extrusion) can only change layer and
    text.
  - Only one entity is dragged at a time. A box selection can be deleted
    or moved to a layer.
  - There is no paper space or layout view.
- **Dimensions.**
  - Arrows are always closed and filled (no DIMBLK or ticks).
  - On screen, DIMCLRD/E/T colors are ignored; the saved block keeps
    them.
  - Text width is estimated.
  - Angular and ordinate dimensions are measured and shown, not edited.
  - A dimension placed on an intersection does not follow the lines.
- **Text.**
  - Underline, overline, strike-through and `\A` in MTEXT are not drawn.
  - Bold and italic are imitated.
  - CJK fonts are not bundled, so those characters show as a
    placeholder.
  - Justified right-to-left lines lose their extra word spacing.
- **Lines.** In flattened blocks, dash patterns ignore the INSERT's
  scale. Lines inside instanced blocks are drawn one pixel wide, without dashes.
- **Edit history.**
  - It is kept per drawing, not per user.
  - Two tabs editing one drawing: the second to write is told to reload
    rather than merged.
- **Large drawings.**
  - The pick index is rebuilt after each edit (0.16 s at 100,000
    entities).
  - The server parses the file again on each save.
