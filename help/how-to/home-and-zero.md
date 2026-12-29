# Home and zero

**Start job** waits until X, Y and Z are zeroed on the stock.

## Home (if you have limit switches)

Under the jog pad, click **Home all**.

To home one axis, or if you have no limit switches, open **Homing, probe and motors**
below it. There, home **X**, **Y** or **Z**, or untick **Limit switches**.

## Zero

1. Look at **Work zero X Y** on the **Job** card. It says **where** to zero, from the project
   settings.
2. [Jog](jog-the-machine.md) the bit to that corner of the stock.
3. Click **Zero X** and **Zero Y**, on the cards at the top.
4. Jog Z down until the bit touches the surface, or [use a touch plate](probe-z.md).
5. Click **Zero Z**.

**Work zero X Y** and **Z zero** on the Job card are ticked.

## Zero beside an edge

With an edge finder, the tool's centre stands half its diameter from the edge. Touch the left edge,
click the **X** position, type minus that half (`-3` for a 6 mm finder) and click **Set**. X0 is
now on the edge itself.

## Zeros cleared?

Disconnecting, disabling motors or an alarm clears the ticks. Home that axis again. If
nothing changed, the tick comes back. Otherwise zero again.

**Changed the bit?** Always zero Z again.

## Go back to zero

Open **Homing, probe and motors** and click **Safe Z, then X0 Y0**.

**Related:** [Where zero is](../explanation/zero-and-depth.md)
