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

Change an operation and the simulation updates by itself. You don't have to leave Simulate
to do it. The **Program** list on the right is the same one as in Design: drag to change the
order, fold a tool's block, hide or delete an operation. A tick marks what has run, and the
operation playing now is highlighted. Click a row to go to that operation in the playback.
The sliders button on the operation card, or on a row, opens that operation's settings in
the panel's place, as in Design, with the carve still in view. Change them and press
**Regenerate Toolpath**. An operation's settings that are open in Design stay open when you
go to Simulate, and the other way round.

A job stopped part way on the machine? Pause on the line where it stopped and use
**Resume from line N** in the G-code viewer: [Restart a job](resume-a-job.md).

**Related:** [What a simulation can't tell you](../explanation/simulation-limits.md)
