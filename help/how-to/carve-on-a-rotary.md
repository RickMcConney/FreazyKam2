# Carve a model on a rotary axis

For a round or square bar held between a chuck and a tailstock, and turned by an **A axis**.

![A pawn being carved on a bar, in the 3D view](../../docs/images/15-rotary-sim.png)

1. Click the stock at the top of the tool list to open the **project settings**.
2. In **Stock**, click **Rotary**. Set its shape, the axis it lies along, its length and its diameter (or side).
   **Chuck end** and **Tail end** are the parts that are held, and not cut. For short pieces, turn **Tailstock**
   off: the top of the last piece is then carved whole.
3. In **Origin**, **In from it** says how far past the held part the work zero is. The program ends by going back to
   zero, so it must be clear of the chuck. Zero your machine at that spot.

   ![The project settings with rotary stock](../../docs/images/15-rotary-stock.png)

4. Click **File → Import file…** and pick the `.stl`. It is laid on the bar, standing on its Z axis.
   Import more models to carve several in a row.
5. Select a model to set its length, its place on the bar and how far it is turned. If it lies across the bar, change
   **Model axis along the bar**: see [Turn a model the right way up](import-a-file.md#turn-a-model-the-right-way-up).
   To size the bar to the models, go back to the **project settings** and click **Fit to parts**, under **Stock**.
   **Margin** is the wood left outside the widest model. The held ends, and room for the stems and cutter, are added.
6. In the tool list, click **CAM**, then **Rotary Carve**.
7. Set:

   | Field | Value |
   |---|---|
   | Passes | **Around** (a spiral, for round pieces) or **Along** (with the grain) |
   | Stem Diameter | How thick a stem holds each piece at both ends |
   | Finishing | A tapered ball nose or a ball nose |
   | Roughing | An end mill |
   | Direction, in each bit's box | **Conventional** to start with. **Climb** is worth trying for the finish. **Around** only |

   ![The Rotary Carve form](../../docs/images/15-rotary-form.png)

8. Click **Generate Toolpath**, then **Simulate**.

Every model on the bar is carved. Hide one to leave it out. Saw the stems off afterwards.

Flat bases and square shoulders are cut to size by the roughing bit, so a tapered finishing bit does not turn them into
a cone. This needs a straight-sided roughing bit, and room for it beside the piece.

The tool stays over the middle of the bar, so undercuts can't be carved.

**Zero the machine:** on the **Machine** step, zero across the bar on its centreline, along it at the distance from the chuck
end that **Origin** shows, and Z where **Origin** says. For a square bar, turn it until a flat face is level on top and press
**Zero A**; a fresh round bar can be zeroed at any angle. See [Rotary axis](../reference/machine-tab.md#rotary-axis).

![The Machine step: the A card, the bar in its chuck with the CCW and CW buttons under it, the outline of the loaded job's pawn on the map, and the A buttons beside Z](../../docs/images/15-rotary-machine.png)

**Before the first cut:** in **Machines → Machine Motion**, set **A Max Rate** and **Accel A** from your
controller's config. Then run the program in the air and check that the bar turns the right way. Turning the wrong
way carves a mirror image.

**Stopped part way?** A rotary program can't be resumed. Don't zero A again. If the A card says **Drop**, click it before
the next run. [Why?](../explanation/rotary-turns.md)

**Related:** [Revolve a line](revolve-a-line.md) · [Carve a 3D model (STL)](carve-a-3d-model.md) ·
[Turning a bar, in the user guide](../../docs/15-rotary.md)
