# Set up your stock

Tell the app what material is on your table.

1. Click the stock at the top of the tool list. The **project settings** open. (The stock in
   the status bar and **File → Project settings…** open them too.)
2. Under **Stock**, type **Width (X)**, **Height (Y)** and **Thickness (Z)** in mm (or inches, if the top
   bar is set to **in**).
3. Pick the **Material**. This sets the automatic feeds and speeds.
4. Click **×**.

![The project settings](../../docs/images/01-setup-stock.png)

**Tip:** measure the thickness. Cut-through depths and the simulation depend on it.

**A round or square bar on a rotary axis?** Switch **Flat board** to **Rotary**: see
[Carve a model on a rotary axis](carve-on-a-rotary.md).

Safe height and Auto Feeds are on the [Job](set-up-the-job.md) card beside them. Machine limits, spindle
and motion are in the [machine profile](set-up-your-machine.md).

## Fit the stock to your parts

1. Draw or import your parts.
2. In the project settings, under **Stock**, type a **Margin**: the room to leave on every side.
3. Click **Fit to parts**. The size is rounded up to the next 10 mm, or half inch if the app is set to inches.

The stock becomes just big enough for everything you can see on the canvas, and it is all moved onto the
stock together. One undo puts it back. An outside cut goes round the part, so make the margin wider than the cutter.

**Related:** [Set your work origin](set-your-work-origin.md) ·
[Materials table](../reference/materials-and-machine.md)
