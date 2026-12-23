# V-carve lettering

V-carving makes letters look hand-carved, with sharp corners and pointed serifs.

1. Add your text with [**Text**](add-text.md) under **Draw** in the tool list, or import it.
2. Select the letters.
3. In the tool list, click **CAM**, then **V-Carve**.
4. Set **Max Depth**.
5. Under **Carving**, pick a **V-bit** or **taper** (best for very fine letters). Open its
   settings to see the widest cut at that depth.
6. Click **Generate Toolpath**.

![V-carve toolpath on lettering](../../docs/images/06-vcarve-2d.png)
![The carved result](../../docs/images/06-vcarve-3d.png)

Each tool's settings are listed under it, with any you changed in blue. Click the list to
edit them. Buttons at the top then show each changed setting's default; click one to go back
to it.

## Letters look flat-bottomed?

The cut hit **Max Depth**. Raise it.

## Only a centre line where the shape is wide?

The shape is wider than the bit cuts at **Max Depth**. Pick a tool under **Clearing**:

- **Same V-bit — no tool change**: the V-bit clears the floor too. Best for small areas.
  A wider **V-bit Stepover** (under Clearing) is faster but leaves higher ridges.
- **An end mill**: quicker on large areas. You change tools once. With **Clear Floor with
  V-bit** ticked under Clearing, the V-bit then clears the corners the end mill can't reach,
  its loops **V-bit Stepover** apart.

## Bit straining, or rough walls?

In the V-bit's settings:

- Tick **Step Down** to carve in several passes instead of one.
- Tick **Finishing Pass** to end with one light pass over the whole shape.

Both are off to start with. Most lettering doesn't need them.

## "Could not compute V-Carve"?

A letter is open or crosses itself. Try another font, or merge letters with
[Boolean → Union](combine-shapes.md).

**Related:** [How V-carving works](../explanation/v-carving.md)
