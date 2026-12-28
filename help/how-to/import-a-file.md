# Import a drawing or model

1. Click **File → Import file…**, or drag the file onto the canvas.
2. Pick the file.

| File | Comes in as |
|---|---|
| **SVG** | Paths. You'll be asked how big it is if the file doesn't say |
| **DXF** | Paths. You'll be asked for units if the file has none |
| **STL** | A rectangle you can move and size. The model shows in 3D when you simulate. On [rotary stock](carve-on-a-rotary.md) it is laid along the bar. [Lying the wrong way?](#turn-a-model-the-right-way-up) |
| **PNG, JPG, WebP** | A picture for 3D carving or photo V-carving |
| **G-code** | A program you can simulate |

## Where it lands

On the [work zero](set-your-work-origin.md): with the zero at the bottom left, the drawing's
bottom left corner is at X0 Y0. The next import goes beside what is already there, 10 mm away, and onto a new
sheet when the stock is full.

On **rotary** stock, a drawing or picture is centred on the bar. STL models are laid on its centreline, one after another
from the chuck, with room for the bit between them.

A drawing on the zero lies against the edge of the stock, so a profile cut **outside** it runs off the stock by
the width of the bit. If you need that room, move the drawing in, or use [Align](align-parts.md) to **Sheet**
with a **Margin**.

## Turn a model the right way up

An STL comes in with its own **Z** axis up, or on rotary stock with Z along the bar. If it was drawn another way, select it
and change that in **Properties**:

| Stock | Setting | Choose |
|---|---|---|
| Flat board | **On the board → Model axis facing up** | The axis of the model that should point up, towards the bit |
| Rotary | **On the bar → Model axis along the bar** | The axis of the model that should run from the chuck to the tail |

Each axis also has a **flipped** choice, for the opposite end. Not sure which one? Try them: the canvas shows the result, and
**Undo** goes back.

- **On a board**, the line below the setting says how tall the model stands, and whether that is more than the stock. It
  keeps its scale, and stays against the work zero. Turn it on the board with the **Rotate** field.
- **On a bar**, **Turn** rotates the model about the bar. Check **From chuck** afterwards: the middle of the model stays
  where it was, so a longer side can reach into the chuck or the next model.

Toolpaths already on the model are made again.

## If nothing appears

- **SVG:** convert text to outlines in your drawing program, then export again.
- **DXF:** explode blocks first. See [supported DXF entities](../reference/file-formats.md#dxf).
- **Wrong size from DXF or SVG:** you picked the wrong units. Re-import. For an SVG, the question shows the
  size each answer gives: Inkscape and Figma use 96 to the inch, Illustrator 72.

## Shapes from SVG won't pocket?

The shape was drawn as a line, not a filled outline, so it's open.
See [Open and closed paths](../explanation/open-and-closed-paths.md).

**Related:** [File formats](../reference/file-formats.md)
