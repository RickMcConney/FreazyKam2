# Flatten your stock

Use **Surface** to face the top of a slab.

1. In the tool list, click **CAM**, then **Surface**. No selection needed.
2. Pick your biggest **end mill** (Surface only offers end mills).
3. Set **Stepover** and **Angle**.
4. Pick a **Direction**. **Mixed** zigzags, cutting both ways with no lift. **Climb** or
   **Conventional** cuts every pass the same way: the tool lifts at the end of each pass and
   goes back to start the next, which takes longer but leaves a more even face.
5. Set a shallow **Depth**.
6. Click **Generate Toolpath**.

The form shows the area it covers: the whole stock. The result is only as flat as your
machine is trammed.

## Flatten only part of it

Draw a closed shape round the part, and pick it under **Boundary**. Selected shapes are at the
top of the list. Use it for a recess for a plate, one high corner, or a board that is larger
than your machine reaches.

- The cutter stays inside the shape, so an inside corner keeps the bit's radius. Draw the shape a
  little larger where that matters.
- A hole in the shape is left standing.
- The bit goes in on a slope, because it starts in the middle of the stock.
- A toolpath that comes later and lies inside the shape starts on the new floor. One beside it
  still starts at the top of the stock.

![The Surface form with a 1/4 inch end mill at 60% stepover and 45°, and diagonal passes covering the whole stock](../../docs/images/05-surface.png)

**Related:** [Set your work origin](set-your-work-origin.md) (bottom-of-stock Z suits slabs)
