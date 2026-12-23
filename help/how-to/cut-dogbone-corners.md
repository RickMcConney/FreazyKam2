# Cut dogbone corners with a toolpath

A round bit leaves its own radius in every inside corner, so a square-cornered part will
not seat in the pocket or slot it cut. **Corner Relief** on a Pocket or Profile cuts a
small notch at each corner the bit cannot reach. The part then fits.

1. Select the shape and open **Pocket**, or **Profile** with **Cut Side** inside or outside.
2. Under **Corner Relief**, pick one:
   - **Dogbone**: a round notch that reaches the corner and bites equally into both walls.
   - **Minimal**: the same, stopping short of the corner by **Stop Short Of The Corner**
     (% of the bit's diameter, 10 % by default). The notch shows less, but the part needs a
     slightly eased corner or a tap to seat.
   - **T-Bone**: the notch runs along the longer wall, past the end of the shorter one, so
     it stays out of the face of a joint.
3. Click **Generate Toolpath**.

The drawing does not change: the notches are part of the toolpath. They are sized for the
bit, so choose another bit and the next Generate makes them to fit it. With a pocket
**Finishing** tool, they are sized for the finishing tool.

Which corners get one:
- A Pocket: the inside corners of its outline, and the corners of every island or hole that
  point into the pocket.
- An inside Profile: the corners of the hole. An outside Profile: the inside corners of the
  part, such as the bottom of a notch.
- A rounded corner tighter than the bit counts as a corner. One the bit can follow does not.

Each notch is a short in-and-out move on every depth pass, and the machine slows for it. On a
small pocket the G-code review may then warn that the bit rubs instead of cutting. Lower the
RPM, or pick **None** where no part has to fit.

Not with **Optimize Path**, and not on a centerline cut.

To notch only some corners, or to keep the notches in the drawing, use **Corners**, under
**Modify**, instead: [Round, chamfer or dogbone corners](round-corners.md).

**Related:** [Clear a pocket](clear-a-pocket.md) · [Cut out a part](cut-out-a-part.md) · [Make a box](make-a-box.md)
