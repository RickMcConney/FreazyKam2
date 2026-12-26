# Simulate a job

1. Click **Simulate** at the top of the window. It opens in **3D**, which shows the material
   removed.
2. Press **Play** (or **Space**).

It opens showing the finished part. Play starts from bare stock.

On [several sheets](use-several-sheets.md), it plays the one picked at the top
of the panel on the right — and on a [tiled job](cut-a-long-board-in-tiles.md), the tile
picked in the same place. On a [double-sided job](cut-both-sides.md) the 3D view shows
the other side's cuts underneath.

![The 3D simulation](../../docs/images/01-sim-3d.png)

Move around the 3D view:

| To | Mouse | Trackpad |
|---|---|---|
| Turn it | Drag | **Shift** + swipe with two fingers, or click and drag |
| Move it | Right-drag | Swipe with two fingers |
| Zoom | Scroll the wheel, or middle-drag | Pinch |

It zooms towards the pointer.

In **2D** it plays flat, with a trail coloured by chip load behind the tool —
the quicker read for travel moves and the order of the cuts. Click a part to select it; parts
are moved in **Design** only.

![The 2D simulation, the trail coloured by chip load](../../docs/images/10-sim-2d.png)

The 3D view colours the cut by chip load too, in the same colours, with the key under the
player. Each spot shows the pass that last took material off it. **Chip load** in the bar
over the view turns the colours off, to see the bare wood. A rapid (G0) move that runs into
the stock leaves a magenta mark.

## Controls

| Control | Does |
|---|---|
| Play / Pause | Start or stop (**Space**) |
| ⏮ ⏭ | To the previous or next tool change, or the start and end |
| **←** **→** keys | To the previous or next operation |
| Timeline | Jump anywhere |
| 1× 5× 20× 100× | Speed |

The G-code runs down the left, in step with the playback. Click a line to go to it.

The bar over the view picks **2D** or **3D** and what is drawn: **Toolpaths**, **Tool**,
**Stock**, **Chip load**, **Shapes**, **Axes** and **Follow tool**.

**For a clean screenshot**, click **Controls** in that bar, or press **H**. The player, the readouts and the bar go. Press
**H** again, or point at the top of the picture, to bring them back. They also come back when you leave Simulate. The
button in the outer corner of each side folds it out of the way.

Click **Design** at the top, or **← Design** at the foot of the panel, to go back to drawing.
**Send to machine** beside it goes to the Machine step.

## What to look for

- The total **time**.
- The **chip load** colour: 🟢 is good.
- The **Checks** on the right: rapids into the stock, cuts outside it, parts nothing holds.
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
**Resume here** under the G-code: [Restart a job](resume-a-job.md).

**Related:** [What a simulation can't tell you](../explanation/simulation-limits.md)
