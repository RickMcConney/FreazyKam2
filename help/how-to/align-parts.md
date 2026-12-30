# Line parts up and space them evenly (Align)

**Align** is under **Modify** in the tool list's **Draw** half. Each button moves the parts at once, and each is one undo step.

1. Select the parts.
2. Click **Align**.
3. With two or more parts, choose what to line them up with:

   | Align to | Lines them up with |
   |---|---|
   | **Selection** | Each other |
   | **Sheet** | The sheet they are on, in from its edge by the **Margin** |

   One part on its own always goes by its sheet.
4. Click an **Align** button: left edges, centres across, right edges, top edges, centres up and down, or bottom edges.

**As one block** (Sheet only) moves the parts together, so their layout stays as it is.

## Space parts evenly

Under **Distribute**, click the button for across or for up and down.

| Setting | Does |
|---|---|
| **Even** | Evens out the gaps between the parts |
| **Gap** | Puts this exact gap between them. Make it at least the cutter's width to cut between parts |
| **Toolpaths** | Puts the gap between them that their outside profiles need: the cutter's width, plus the stock allowance and the finishing pass on both walls |

Against the selection it needs three parts for **Even**. The outer two stay where they are.

## Parts that won't move, or move together

- A group moves as one part.
- Parts tied by a [constraint](use-constraints.md) move together, and one held by the stock's edge stays. The form says so; point
  at that line to see the constraints on the canvas.

**Related:** [Snap to the grid and to other parts](snap-to-grid.md) · [Move, resize and rotate](move-resize-rotate.md)
