# Hold parts down

**Hold-down** is everything about how the job stays put while it is cut: tabs, holding
strips, and the double-sided and tiled jobs. Click **Hold-down** in the tool rail, just
under **Toolpath**.

| Tile | Use it for |
|---|---|
| **Tabs** | A few parts with space round them. See [Add holding tabs](add-holding-tabs.md). |
| **Strips** | A tightly nested sheet. See [Hold a nested sheet](hold-a-nested-sheet.md). |
| **Two-Sided** | Cutting both faces of a board. See [Cut both sides](cut-both-sides.md). |
| **Tiling** | A board longer than the machine. See [Cut a long board in tiles](cut-a-long-board-in-tiles.md). |

## Parts cut free

Under the tiles, **Parts cut free** lists every part a profile cuts right through the
stock, and what holds it: its tabs, or holding strips. A part held by **nothing** is shown
in amber. On the last pass the cutter can throw it, or it shifts into the bit and breaks it.
The export check warns about it too.

Click a part in the list to open its tabs (or its strips), with the part selected.

An onion skin (a cut that stops just short of the bottom) holds the part by itself, so it
is not listed.

An **inside** profile through the stock frees the piece inside its line: a hole's slug, or a
part cut to the inside of its line. It is listed once it is 25 mm across or more; a smaller
slug drops through the hole it leaves.

## Other ways in

- The **Tabs** line in a Profile form: **Add tabs** or **Edit** opens the Tabs form on the
  parts that profile cuts.
- The tab count beside an object in **Objects**.
- In the **Toolpaths** step: the **Hold-down** link under Add toolpath.

**Related:** [Cut out a part](cut-out-a-part.md) · [Add holding tabs](add-holding-tabs.md)
