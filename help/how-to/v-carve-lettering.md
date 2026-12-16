# V-carve lettering

V-carving makes letters look hand-carved, with sharp corners and pointed serifs.

1. Add your text with [**Text**](add-text.md) in the Draw tab, or import it.
2. Select the letters.
3. Under **CAM Operations**, click **V-Carve**.
4. Pick a **V-bit** or **taper** (best for very fine letters).
5. Set **Max Depth**. Read the line under it: it says the widest cut at that depth.
6. Click **Generate Toolpath**.

![V-carve toolpath on lettering](../../docs/images/06-vcarve-2d.png)
![The carved result](../../docs/images/06-vcarve-3d.png)

## Letters look flat-bottomed?

The cut hit **Max Depth**. Raise it.

## Only a centre line where the shape is wide?

The shape is wider than the bit cuts at **Max Depth**. Pick a **Clearing Tool**:

- **Same V-bit — no tool change**: the V-bit clears the floor too. Best for small areas.
  A wider **V-bit Stepover** is faster but leaves higher ridges.
- **An end mill**: quicker on large areas. You change tools once.

## Bit straining, or rough walls?

- Tick **Step Down** to carve in several passes instead of one.
- Tick **Finishing Pass** to end with one light pass over the whole shape.

Both are off to start with. Most lettering doesn't need them.

## "Could not compute V-Carve"?

A letter is open or crosses itself. Try another font, or merge letters with
[Boolean → Union](combine-shapes.md).

**Related:** [How V-carving works](../explanation/v-carving.md)
