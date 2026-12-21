# Clear a pocket

Use **Pocket** to cut away the area inside a closed shape.

1. Select a closed shape.
2. Click **Pocket** under **Toolpaths** in the tool list on the left (or **Add toolpath**
   in the bar under the selection, then **Pocket**).
3. Set **Depth**.
4. Pick a tool under **Clearing**.
5. Click **Generate Toolpath**.

Shapes inside the outline are left standing as islands. You don't need to mark them.

![A pocket toolpath](../../docs/images/01-pocket-toolpath.png)

## Clean walls and sharper corners

Pick a smaller tool under **Finishing**. It cuts the corners the clearing tool can't reach, then
runs round the walls once at full depth. It has its own stepover and step down.

- Tick **Finish Floor** to go over the floor too. It takes longer.
- Pick **Same tool** to clean up the walls without changing tools.

## Ring shapes

Selected two shapes, one inside the other? Tick **Invert Pocket** to switch between
clearing the ring and clearing the middle.

## No single closed shape?

While the Pocket form is open, hover an area enclosed by several lines. It highlights.
Click to make it a pocket shape.

## Strategy said "declined"?

Not an error. Auto cut it instead. **Alt**-click **Generate** to force your choice.

**Related:** [Which strategy to use](../explanation/pocket-strategies.md) ·
[All Pocket settings](../reference/operations.md#pocket)
