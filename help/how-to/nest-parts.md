# Nest parts on a sheet

**Nest** packs parts onto the stock to save material.

1. Select the parts.
2. In the tool list, under **Modify**, click **Nest**. In the **CAM** half it is under **Job**.
3. Set:

   | Setting | Typical |
   |---|---|
   | Gap | **Toolpaths** if the parts have an outside profile already, else **Cutter** or **Set** |
   | Part Gap | With **Set**: tool diameter plus a little |
   | Edge Margin | Room for clamps |
   | Rotation Step | **15°** for plywood/MDF, **None** if grain matters |
   | Pack From | Click the corner to start in, the middle of an edge to centre the parts on it, or the middle of the board. Then **Horizontal** (rows) or **Vertical** (columns) |

4. Click **Nest on Stock**.
5. Regenerate any amber operations, and check your tabs. Packed tight? Use
   [holding strips](hold-a-nested-sheet.md) instead.

![Nine parts nested to the left](../../docs/images/09-nest.png)

Parts that don't fit go onto more sheets of the same stock (**Use more sheets**, on by
default). Untick it and they're parked above the stock instead.

## Take the gap from the toolpaths

Give the parts their outside profiles first. Choose **Gap** → **Toolpaths**, and **Part Gap** shows
the room those cuts need: the cutter's width, plus the stock allowance and the finishing pass on both walls.
A 6 mm end mill with a 0.3 mm finishing pass makes 6.6 mm.

Neighbours stand exactly that far apart, so along straight edges their cuts run down the same line and
neither takes the finishing stock off the other. The part that needs most sets the gap for all.

After you change the tool, the allowance or the finishing pass, nest again.

## Nest before there are toolpaths

Choose **Gap** → **Cutter** and pick the end mill you will cut with. This was **Shared lines**. Parts stand
exactly one cutter apart. Profile them outside with the same tool and **Optimize Path** on, and the line
between two parts is cut once. It leaves no room for a stock allowance or a finishing pass.

## If a neighbour cuts your tabs away

A part's profile lifts over its own tabs, not over those of the part next to it. After nesting, the form
says how many tabs are lost that way. Click **Place Holding Strips** to
[join the parts with strips](hold-a-nested-sheet.md) instead. Every cut lifts over those, and the parts' own tabs go.
One undo brings them back.

With **Optimize Path**, a tab on a line two parts share stays.

## More options

| Option | Use when |
|---|---|
| **Fill stock with copies** | You want many of one part (button becomes **Fill Stock**) — see below |
| **Nest inside holes** | You want small parts inside big ones (offcut ends up in pieces) |
| **Avoid other paths** | The sheet already has parts on it |
| **Use more sheets** | The parts won't all fit on one board — see [Work on several sheets](use-several-sheets.md) |

## Fill the stock with one part

1. Draw the part and give it its toolpaths and tabs first.
2. Select just that part (a part can be several paths, such as a plate and the text inside it).
3. Open **Nest**, tick **Fill stock with copies**.
4. Set **Parts** to how many you want, counting the original, or leave it blank for as
   many as fit.
5. Leave **Copy its toolpaths to every copy** ticked.
6. Click **Fill Stock**.

Every copy gets the part's toolpaths and tabs. The copied toolpaths share a batch with the
original, so editing one edits them all. Inlays are not copied, since they're cut as a pair.

To change the fill later, click its **Nest ×N** row at the top of the **Objects** tab, change
the settings, and click **Update Nest**.

**Related:** [Nesting for a usable offcut](../explanation/nesting.md) ·
[User guide: Fill stock with copies](../../docs/09-nesting.md#fill-stock-with-copies)
