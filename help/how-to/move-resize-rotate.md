# Move, resize and rotate

## By dragging

| Drag | Does |
|---|---|
| The object | Move |
| A corner handle | Resize |
| **Shift** + corner handle | Resize evenly: width and height keep their ratio |
| An edge handle | Stretch one way |
| **Shift** (or **Alt**) + edge handle | Skew |
| The handle above | Rotate |

**Ratio** in Properties (next to **Shape** or **Transform**) keeps width and height in
proportion until you turn it off: a typed width sets the height to match, and every corner
and edge handle resizes evenly.

**Arrow keys** nudge 1 mm. Hold **Shift** for 10 mm, **Alt** for 0.1 mm.

## By typing exact numbers

1. Select the object.
2. In **Properties → Transform**, type the centre, width, height or angle. With **Ratio**
   on, the other side follows a typed width or height.

Numbers are positions, not moves. Typing `75` in CX puts the centre **at** X 75.

## Flip

Click **Mirror X** or **Mirror Y** in Properties.

## Watch out

With **Lock dragging** on, handles and dragging are off, and the **CAM** half of the tool list
turns it on. Hold **Shift** to drag anyway, or [unlock it](lock-dragging.md).

A gear, escapement, pendulum or track has no resize handles: change its settings instead.

**Related:** [Keep parts a set distance apart](use-constraints.md)
