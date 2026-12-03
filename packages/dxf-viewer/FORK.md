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
  `SetEntitiesHidden(lines, hidden)` (the same for many, each buffer uploaded
  and the scene drawn once),
  `AddEntityOverlay(entities, {color, renderOrder})` (builds the entities with
  the same scene code, origin, tables, blocks and fonts on the main thread;
  `color` overrides their colors, for highlights) / `RemoveOverlay(group)`, and
  `GetControls()`. `GetParsedEntity` and `AddEntityOverlay` need the
  `retainParsedDxf` option. The app shows an edited entity by hiding the original and
  drawing its edited copy as an overlay.

- Line styles (`DxfScene.js`, `parser/`): each line batch's `lineType` key is
  now a style id (upstream always used 0). `_GetLineType` resolves the
  entity's lineweight and linetype (entity, ByLayer, defaults); block content
  takes ByBlock values from the INSERT and ByLayer from the layer it lands on,
  as colors do. The scene carries `lineStyles` (width and dash pattern in
  drawing units, from `$INSUNITS`, `$LWDEFAULT`, `$LTSCALE` and code 48). The
  parser reads a layer's lineweight (370) and no longer fails on an LTYPE
  entry whose elements come before their count.
  `tests/viewer-line-styles.test.ts` checks the styles against dxf-core.

- Styled lines (`StyledLines.js`, `DxfViewer.js`): every line batch outside
  instanced blocks is also drawn as instanced segment quads with round caps
  and joins. Lineweights are in screen pixels (96 per inch, at least one
  device pixel), as AutoCAD shows them in model space; dash patterns are in
  drawing units, computed per fragment from the distance along the entity;
  a dot (a 0 element, or a dash shorter than the line is wide, as in QCAD's
  DOT) is drawn the width of the line, at least one pixel.
  Options `lineWeights` / `lineTypes` and `SetLineStyles()` switch them
  without reloading (both off: upstream's one-pixel lines). The segment
  buffers are hidden together with the plain ones by `SetEntityHidden`.
  Limitations: lines inside instanced (not flattened) blocks stay plain. In
  flattened blocks, dash patterns are not scaled by the INSERT's scale, run on
  across block lines that meet end to end, and ByBlock in a nested block takes
  the outermost INSERT's style (as upstream does for colors).

- Fonts (`TextRenderer.js`, `DxfScene.js`, `DxfViewer.js`): the font
  pre-scan checks every string instead of stopping at the first character no
  font has, and keeps those characters (`GetMissingChars()`). Each overlay gets
  its own copy of the font fetcher list (the renderer empties the list it is
  given, so overlays built after the first could lack fonts).
- Right-to-left text (`Bidi.js`, `ArabicShaping.js`, `TextRenderer.js`): the
  Unicode Bidirectional Algorithm (`bidi-js`) orders the characters of TEXT
  strings, and of each MTEXT line after line breaking in logical order, with
  the paragraph's direction and mirrored brackets. Arabic letters are replaced
  by their presentation forms first (no OpenType shaping here). Justified
  lines of right-to-left paragraphs lose the extra word spacing.
- TEXT (`TextRenderer.js`, `parser/entities/text.js`): alignment follows
  AutoCAD (ink box horizontally, nominal height for TOP and MIDDLE, descender
  for BOTTOM; FIT and ALIGNED span the ink along their slant). New: obliquing
  angle (51), backward and upside-down flags (71), and TEXT in a mirrored OCS.
- MTEXT (`MTextFormatParser.js`, `TextRenderer.js`): `\H`, `\W`, `\Q`, `\T`,
  `\f`/`\F` bold and italic, and `\c` are read; `\C0`/`\C256` reset the color.
  The format is scoped by `{}`. Italic is drawn slanted and bold as each glyph
  drawn twice (no bold or italic fonts). Lines are as high as their largest
  characters. An unknown code with a `;`-terminated argument is hidden.
  Underline, overline, strike-through and `\A` are not drawn.
- Text boxes (`DxfScene.js`, `DxfViewer.js`): the box each top-level TEXT and
  MTEXT was drawn in is kept (`GetTextBox(line)`; overlay groups carry theirs
  in `userData.textBoxes`), for picking text by its real extent.
- Teardown: `Unsubscribe()` and `RemoveOverlay()` do nothing after
  `Destroy()`, so UI cleanup can run after the viewer is gone.

Known limitation: ATTRIB text after an INSERT is tagged with the ATTRIB's own
line, not the INSERT's. It matters once INSERTs can be edited (not planned).

Changed spots are marked `[cad fork]` in the code.
