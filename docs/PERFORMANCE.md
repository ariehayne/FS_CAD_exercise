# Performance: a drawing of 100,000 lines

`tests/performance.test.ts` builds a 13 MB R2018 file with 100,000 LINEs
(plus 8 circles), using `tests/helpers/largeDxf.ts`, and times what the app
does with it. Its limits are several times the times below, so it catches a
change that makes something much slower, not ordinary differences between
machines. The browser numbers come from the same file uploaded to the app.

Measured on a laptop (Apple silicon, Node 22, Chrome), 60 Hz screen:

| Step | Time |
| --- | --- |
| Parse in dxf-core (server, on upload or first open) | 0.84 s |
| Open in the browser, from navigation to drawn | 1.5 s (the viewer's worker parses in 0.2 s) |
| Hover and drag (pick, snap, edit preview) | one frame, 16 ms |
| Build the pick index | 0.16 s, after each edit |
| Crossing box over 75,000 lines | selected in 21 ms, highlighted in 0.28 s |
| Delete 75,000 lines, undo, redo | about 0.12 s each |
| Save without edits | instant: the original bytes |
| Save 1,000 moves and 50,000 deletions | about 1 s, most of it parsing again |

## Why it is fast enough

- **The viewer draws in batches.** dxf-viewer merges entities of the same
  layer, color and style into a few GPU buffers. Edits never rebuild the
  scene. An edited entity's ranges in those buffers are collapsed, and its
  new form is drawn as a small overlay. Many entities are hidden together,
  with each buffer uploaded once (`SetEntitiesHidden`).
- **Picking and snapping use a grid** (`dxf-core/src/spatial.ts`). Each
  mouse move looks only at the entities near the cursor: 0.013 ms instead of
  about 70 ms for searching all 100,000.
- **Edits are a list of commands applied to the original.** The handle
  lookup this needs is built once per drawing, so applying the edits on each
  drag move takes 0.01 ms. Undo just drops the last step.
- **Saving splices bytes.** Untouched records are copied as they are, so
  the cost does not depend on how much is edited. Without edits, the
  original is returned as it is.

## What would be next

- **Update the pick index in place.** Today it is rebuilt after each edit,
  which costs 0.16 s at this size.
- **Keep the parsed structure on the server**, so that saving does not
  parse the file again.
- **Highlight a very large selection by recoloring its ranges** in the
  existing buffers, instead of building overlay geometry for it.
- **Send the entities in a compact form.** The JSON for 100,000 entities is
  11 MB, close to the file itself, and the browser downloads both (the
  viewer reads the file, the editor the JSON).
