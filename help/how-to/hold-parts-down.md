# Hold parts down

**Hold-down** is how the parts stay put while they are cut: tabs and holding strips. It is
a group in the tool list's **CAM** half, under **Toolpaths**. A double-sided or tiled job is
set up under **Job**, just below it.

| Tile | Use it for |
|---|---|
| **Tabs** | A few parts with space round them. See [Add holding tabs](add-holding-tabs.md). |
| **Holding Strips** | A tightly nested sheet. See [Hold a nested sheet](hold-a-nested-sheet.md). |

## Parts cut free

Click the stock at the top of the tool list. On the **Job** card of the project settings,
**Parts cut free** counts the parts a profile cuts right through the stock, and says in amber
how many of them **nothing** holds. On the last pass the cutter can throw such a part, or it
shifts into the bit and breaks it. The preflight and the export check warn about it too.

**Add tabs…** beside it opens the Tabs form with exactly those parts selected.

An onion skin (a cut that stops just short of the bottom) holds the part by itself, so it
is not counted.

An **inside** profile through the stock frees the piece inside its line: a hole's slug, or a
part cut to the inside of its line. It is counted once it is 25 mm across or more; a smaller
slug drops through the hole it leaves.

## Other ways in

- The **Tabs** line in a Profile form: **Add tabs** or **Edit** opens the Tabs form on the
  parts that profile cuts.
- The tab count beside an object on the **Objects** tab.
- A selected part's **Properties**: under **Held by**, what holds it — **Tabs · 4**,
  **Strips**, or **Not held** in amber when a through cut sets it free and nothing holds it,
  one button for each when a selection mixes them. Click one to edit that, or to choose in
  Hold-down.
- Right-click a part: **Add tabs…** or **Edit tabs…**, and **Hold with strips…** or **Edit
  holding strips…**. Right-click empty canvas for **Hold-down…**.

**Related:** [Cut out a part](cut-out-a-part.md) · [Add holding tabs](add-holding-tabs.md)
