# Revolve a line into a 3D model

Draw half the outline of a turned shape, such as a pawn, a finial or a handle, and spin it into a solid.

1. Set the stock to **Rotary**: see [Carve a model on a rotary axis](carve-on-a-rotary.md).
2. With the **Pen**, draw the outline on one side of the red or green centreline. Press **Esc** to finish the line.
   Start or end it on the centreline for a pointed or rounded tip. An end that stops short is closed with a flat face.

   ![Half a pawn's outline, drawn above the centreline](../../docs/images/15-revolve-line.png)

3. Select the line and click **Draw → Revolve**, then **Revolve**.

   ![The pawn made from the line](../../docs/images/15-revolve-model.png)

4. Carve it with **CAM → Rotary Carve**, as an imported model.

The model follows its line: edit the line's points, and the model and its toolpath are made again.

The line must be one path and must not cross the centreline.

**Related:** [Draw with the pen](draw-with-the-pen.md) · [Edit points](edit-points.md)
