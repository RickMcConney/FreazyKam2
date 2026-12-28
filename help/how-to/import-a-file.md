# Import a drawing or model

1. Click **File → Import file…**, or drag the file onto the canvas.
2. Pick the file.

| File | Comes in as |
|---|---|
| **SVG** | Paths. You'll be asked how big it is if the file doesn't say |
| **DXF** | Paths. You'll be asked for units if the file has none |
| **STL** | A rectangle you can move and size. The model shows in 3D when you simulate. On [rotary stock](carve-on-a-rotary.md) it is laid along the bar |
| **PNG, JPG, WebP** | A picture for 3D carving or photo V-carving |
| **G-code** | A program you can simulate |

## Where it lands

On the [work zero](set-your-work-origin.md): with the zero at the bottom left, the drawing's
bottom left corner is at X0 Y0. The next import goes beside what is already there, 10 mm away, and onto a new
sheet when the stock is full. On rotary stock it is centred on the bar.

A drawing on the zero lies against the edge of the stock, so a profile cut **outside** it runs off the stock by
the width of the bit. If you need that room, move the drawing in, or use [Align](align-parts.md) to **Sheet**
with a **Margin**.

## If nothing appears

- **SVG:** convert text to outlines in your drawing program, then export again.
- **DXF:** explode blocks first. See [supported DXF entities](../reference/file-formats.md#dxf).
- **Wrong size from DXF or SVG:** you picked the wrong units. Re-import. For an SVG, the question shows the
  size each answer gives: Inkscape and Figma use 96 to the inch, Illustrator 72.

## Shapes from SVG won't pocket?

The shape was drawn as a line, not a filled outline, so it's open.
See [Open and closed paths](../explanation/open-and-closed-paths.md).

**Related:** [File formats](../reference/file-formats.md)
