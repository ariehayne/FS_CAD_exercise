# dxf-viewer fork

Forked from [vagran/dxf-viewer](https://github.com/vagran/dxf-viewer) at tag
`v1.0.51` (commit `8faf151086e2e1d116edee3f08d300c1c29d3160`), MPL-2.0. The
upstream files were imported unchanged in their own commit ("Import
dxf-viewer 1.0.51 unchanged"), so `git diff <import commit> -- packages/dxf-viewer`
shows exactly what the fork changed. Each change is listed below.

## Changes

- `package.json`: private workspace package; upstream's scripts and dev tools
  (they need upstream's `test/` folder, which is not imported) removed.
- Source lines (`parser/DxfParser.js`, `DxfScene.js`): each parsed entity gets
  `sourceLine`, the 1-based line of its `0` group code. While a top-level
  entity is rendered, every batch, indexed chunk and instance list records the
  `(line, start, end)` ranges that entity wrote; they are serialized with the
  scene as `sourceRanges` (Int32Array). The app maps a line to dxf-core's
  entity record, so handle rules live in one place. Block definitions are not
  tagged (shared by every insert); the INSERT or DIMENSION that places them is.
  `tests/viewer-source-lines.test.ts` checks the lines against dxf-core on
  every test file.

- Line endings (`parser/DxfParser.js`): lines split on LF or CRLF only, like
  dxf-core. Upstream also split on a lone CR, so a CR inside a text value broke
  parsing or shifted every following source line.
- Single-entity API (`DxfViewer.js`, `index.d.ts`), by source line:
  `GetParsedEntity(line)`, `SetEntityHidden(line, hidden)` (collapses the
  entity's ranges in the GPU buffers and restores them exactly),
  `AddEntityOverlay(entities, {color, renderOrder})` (builds the entities with
  the same scene code, origin, tables, blocks and fonts on the main thread;
  `color` overrides their colors, for highlights) / `RemoveOverlay(group)`, and
  `GetControls()`. `GetParsedEntity` and `AddEntityOverlay` need the
  `retainParsedDxf` option. The app shows an edited entity by hiding the original and
  drawing its edited copy as an overlay.

Known limitation: ATTRIB text after an INSERT is tagged with the ATTRIB's own
line, not the INSERT's. It matters once INSERTs can be edited (not planned).

Changed spots are marked `[cad fork]` in the code.
