# Mini CAD Viewer & Editor

Upload a DXF file, view it, select and edit entities, add dimensions, and
save a new DXF in which everything not edited stays byte for byte as it
was. TypeScript throughout: a Fastify server (`apps/server`), a React app
(`apps/web`), a shared DXF library (`packages/dxf-core`), and a fork of
[dxf-viewer](https://github.com/vagran/dxf-viewer) (`packages/dxf-viewer`).

## Run

Node 22.12 or later: `npm install`, then `npm run dev`, then open
http://localhost:5173. Or `docker compose up --build` and open
http://localhost:8080 (`PORT=9000 docker compose up --build` for another
port). `npm run check` runs typecheck, lint and about 1,050 tests. The
tests that reopen saved files in ezdxf run after `npm run setup:py`. All
test files are in `fixtures/`; their sources are listed in
[fixtures/SOURCES.md](fixtures/SOURCES.md).

## Design choices

- **Save splices bytes.** The tokenizer records where each value sits in
  the file. Saving rewrites only changed values, cuts deleted entities, and
  adds new ones at the end of their section. Everything else is copied, so
  it cannot change. A test saves every fixture unedited and compares bytes.
- **Edits are one list of commands** (`move`, `delete`, `setProp`,
  `moveDimText`, `addDimension`, `addEntity`). The view, undo/redo, the
  history kept on the server, and save all come from it, so the same edits
  give the same file. Added entities and dimensions are written at the end
  of their section, with handles from `$HANDSEED`.
- **One handle rule.** The handle is code 5. Without one, or if it is a
  duplicate, the handle is `L<line>`, and it is never written to a file.
  The fork tags what it draws with each entity's source line, so the viewer
  and dxf-core always agree.
- **Dimensions** are laid out by dxf-core, both for the screen and for the
  block written on save. They follow any entity whose end, middle or
  center they sit on, so this also works in files from other programs.
- **Picking runs on the CPU** with a grid index and a tolerance in pixels.
- **Far from the origin.** The viewer draws relative to a point inside the
  drawing, in double precision before the GPU's single precision; picking,
  snapping and saving are double precision. A part 10,000,000 mm away
  zooms to 1 mm across the screen with no shaking
  (`fixtures/generated/far_from_origin.dxf`).

## What the fork changes, and why

Each change is listed in
[packages/dxf-viewer/FORK.md](packages/dxf-viewer/FORK.md), and the
unchanged upstream import is its own commit.

- **Source line tags**, so its entities match dxf-core's handles.
- **Hiding an entity and drawing overlays**, so edits show without
  reloading the file.
- **Lineweights and linetypes**: lines drawn as quads with round joins,
  and dash patterns computed along each line, as upstream draws every
  line one pixel wide and solid.
- **Text:** alignment fixes, bidi for Hebrew and Arabic, MTEXT codes, and
  a fallback for missing fonts.

## Not built

These bonus items were not built:

- editing inside a block;
- loading a 100 MB file with cancel.

Only LINE, CIRCLE, ARC, TEXT, MTEXT and DIMENSION are editable. Other
types are drawn and saved untouched.

## Known limitations

- Only one entity is dragged at a time. A box selection can be deleted or
  moved to a layer.
- Entities with a negative extrusion can only change their layer or text.
- Dimensions:
  - arrows are always closed and filled;
  - DIMCLRD/E/T colors are not shown;
  - the text width is estimated;
  - angular and ordinate dimensions are shown but not edited.
- A dimension placed on an intersection does not follow the lines.
- MTEXT underline, overline, strike-through and `\A` are not drawn. Bold
  and italic are imitated, and CJK fonts are not bundled.
- Lines inside instanced blocks are drawn plain.
- The viewer draws relative to one point for the whole drawing: the first
  point in the file. A drawing far from the origin with a stray entity
  near 0,0 written first loses that precision.
- If two tabs edit the same drawing, the one that writes second is asked
  to reload; the edits are not merged.
- At 100,000 entities the pick index takes 0.16 s to rebuild after each
  edit. See [docs/PERFORMANCE.md](docs/PERFORMANCE.md).
