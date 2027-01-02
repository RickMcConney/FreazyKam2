# Change the cut order

1. In **Design**, click the **Program** tab on the right.
2. Drag a row up or down. Drag a tool's header to move all its rows. The chevron on the
   header folds a tool's rows to one line, to make room for a long program.

The list top-to-bottom is the order the machine cuts.

![The Program list](../../docs/images/04-toolpaths.png)

## Fewer tool changes, parts cut free last

A **Group by tool** button appears when the program can do with fewer tool changes, or when
something is cut after the cut that frees its part.

1. Click it. The list shows the new order, with the rows that move marked. Nothing has changed
   yet.
2. Click **Apply** to use it, or **Cancel** to keep your own order. Undo takes it back in one
   step.

It puts **inside features first, outlines last**. That can take a tool change more than you have
now; it says so when it does.

## Leave a cut out

Hover the row and click the **eye**. Hidden cuts are left out of the G-code.

**Related:** [Operations and the program](../explanation/operations.md)
