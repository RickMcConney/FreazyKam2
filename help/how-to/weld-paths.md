# Join open paths into closed shapes (Weld)

A pocket or V-carve needs a closed shape. **Weld** joins loose lines and curves end to end
to make one. It is under **Path Tools** in the Draw tab.

1. Select the paths to join.
2. Click **Weld**.
3. Set **Max Gap**. Ends this close, or closer, are joined.
4. Check the count of closed shapes, then click **Weld Paths**.

The closed shapes replace the paths they were made from. One weld can make several shapes.

- Only ends join. An end that stops partway along another path does not.
- If a closed shape is already drawn there, the loose lines over it are removed and no
  second shape is made.
- Paths that don't close a shape are left as they were. The form counts them and shows the
  next gap to try.
- Toolpaths on the replaced paths are removed. Undo brings everything back.

**Related:** [Edit points on a path](edit-points.md) · [Combine shapes](combine-shapes.md)
