# Combine shapes (Boolean)

Merge shapes, keep only where they overlap, or cut one out of another. **Boolean** is under
**Modify** in the tool list.

1. Click the shape to **keep** first, then Shift-click the others.
2. Click **Boolean**.
3. Under **Operation**, pick **union**, **intersect** or **subtract**.
4. Click **Apply Boolean**.

For Subtract, the first shape you clicked is kept and the others are cut away from it.
The originals are hidden, not deleted.

## Toolpaths you already made

Toolpaths on the originals move to the result and are generated again. If two shapes had the same
cut, one is left. Different cuts all move, so check them: a pocket made for one small shape now
clears the whole result. Holding tabs stay in place, unless their line is gone.

![A union of a rectangle and a circle](../../docs/images/02-boolean.png)

## Change it later

Select the result and click **Edit** beside **Made by Boolean** in its Properties to change the settings later. You can switch union to subtract, say, without picking the shapes again.

**Related:** [Grow or shrink a shape](offset-a-shape.md) · [Round, chamfer or dogbone corners](round-corners.md)
