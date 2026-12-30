# Add holding tabs

Tabs are small bridges of wood that keep a part from flying loose on the last pass.

1. Select the outline you'll cut out.
2. In the tool list, click **CAM**, then **Tabs** under **Hold-down**.
3. Set:

   | Field | Typical |
   |---|---|
   | Count | `4` |
   | Length | `8` mm |
   | Height | `2`–`3` mm |
   | Ramp Over Tabs | off, or `15`° |

4. Click **Apply Tabs**.
5. Drag any tab along the line to move it.

Any **Profile** on this outline now leaves the tabs.

![The Tabs form beside a hexagon with four orange tabs on its outline, listed under Current Tabs](../../docs/images/05-tabs.png)

## Ramp over them

With **Ramp Over Tabs** on, the cutter slopes up onto each tab and down off it instead
of lifting straight up. That is gentler on the bit and leaves a cleaner tab. The angle
belongs to the tabs, so every profile on the outline uses it. A change applies straight
away to the tabs that are there.

## Place them by hand

1. Click **Click to Place** in the Tabs form.
2. Click on an outline to put a tab there.
3. Drag a tab to move it. **Shift-click** one to delete it.

## Remove them

Click the bin beside a tab under **Current Tabs** to remove that one, or **Remove N Tabs**
for all of them.

## Several parts at once

Select them all (drag a box), then **Apply Tabs to N Paths**. Every part gets the same
tabs. It's one undo. To change or remove them, select the parts again and open **Tabs**.

**Packed tight on a sheet?** Use [holding strips](hold-a-nested-sheet.md) instead. Tabs
can't hold a part to waste that's been cut loose.

## Where to put them

- On straight edges, not corners.
- Away from delicate details.
- Where cleanup is easy. You'll cut them with a chisel and sand.

**Moved parts by nesting?** The Nest form says when a neighbour's cut goes through a tab. Hold-down and the export check
do not count such a tab as holding the part.

**Related:** [Cut out a part](cut-out-a-part.md) · [Hold a nested sheet](hold-a-nested-sheet.md)
