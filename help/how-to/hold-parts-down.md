# Hold parts down

**Hold-down** is everything about how the job stays put while it is cut: tabs, holding
strips, and the double-sided and tiled jobs. It is a group in the tool list on the left,
under **Toolpaths**.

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
- A selected part's card on the canvas: under **Held by**, what holds it — **Tabs · 4**,
  **Strips**, or **Not held** in amber when a through cut sets it free and nothing holds it,
  one button for each when a selection mixes them. Click one to edit that, or to choose in
  Hold-down.
- Right-click a part: **Add tabs…** or **Edit tabs…**, and **Hold with strips…** or **Edit
  holding strips…**. Right-click empty canvas for **Hold-down…**, where a double-sided or
  tiled job is set up.
- In **Add toolpath**: the **Hold-down** link under the operations.

**Related:** [Cut out a part](cut-out-a-part.md) · [Add holding tabs](add-holding-tabs.md)
