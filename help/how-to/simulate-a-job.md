# Simulate a job

1. Click **Simulate G-code** in the toolbar (the green button). It's grey until there is a
   toolpath to simulate.
2. It opens in the **3D View**, which shows the material removed.
3. Press **Play** (or **Space**).

It opens showing the finished part. Play starts from bare stock.

On [several sheets](use-several-sheets.md), it plays the one picked in the toolbar's
**◀ Sheet 1 of 3 ▶** picker — and on a [tiled job](cut-a-long-board-in-tiles.md), the
tile picked in the same place. On a [double-sided job](cut-both-sides.md) the 3D view shows
the other side's cuts underneath.

![The 3D simulation](../../docs/images/01-sim-3d.png)

Move around the 3D view:

| To | Mouse | Trackpad |
|---|---|---|
| Turn it | Drag | **Shift** + swipe with two fingers, or click and drag |
| Move it | Right-drag | Swipe with two fingers |
| Zoom | Scroll the wheel, or middle-drag | Pinch |

It zooms towards the pointer.

In the **2D View** it plays flat, with a trail coloured by chip load behind the tool —
the quicker read for travel moves and the order of the cuts.

![The 2D simulation, the trail coloured by chip load](../../docs/images/10-sim-2d.png)

The 3D view colours the cut by chip load too, in the same colours, with the key under the
player. Each spot shows the pass that last took material off it. **Chip load** in the bar
over the view turns the colours off, to see the bare wood. A rapid (G0) move that runs into
the stock leaves a magenta mark.

The panel's **Checks** also warn about two things that look fine in the toolpaths:

- **Cuts past the stock edge**: a cut where the whole bit has left the stock, from a part
  drawn partly off it, stock set smaller than the board, or an imported program laid out
  for other stock. A part cut flush with the edge is fine, since the bit's near side stays
  on the stock. Click a line to go to that cut.
- **Parts cut free with no tabs or strips**: the same parts the Hold-down panel lists.

## Controls

| Control | Does |
|---|---|
| Play / Pause | Start or stop (**Space**) |
| Reset | Back to start |
| Slider | Jump anywhere |
| 1× 5× 20× 100× | Speed |
| Document icon | Show the G-code |
| **×** | Close |

While the simulation is open, the toolbar's Simulate button turns into a red **Stop**.
It closes the simulation too, even when you've hidden the player in the 3D view.

## What to look for

- The total **time**.
- The **chip load** colour: 🟢 is good.
- Pockets too deep, flat spots, missed areas.

Change an operation and the simulation updates by itself.

A job stopped part way on the machine? Pause on the line where it stopped and use
**Resume from line N** in the G-code viewer: [Restart a job](resume-a-job.md).

**Related:** [What a simulation can't tell you](../explanation/simulation-limits.md)
