# Why a rotary's turns add up

## The controller doesn't know it's a circle

Turn a bar all the way round and it looks just as it did. To you, 0°, 360° and 720° are the same place. To the controller
they are three different places. It treats A like a ruler that goes on forever.

Say you sand for 100 turns. The bar ends up where it began, but the controller has A at 36,000°. The next job starts by
going to A0, so it turns the bar **back 100 times** before the first cut. At 10 rpm that is 10 minutes.

## What Drop turns does

It corrects the number and moves nothing. The whole turns are taken off, and what is left over is kept:

| | A reads | The bar stands |
|---|---|---|
| Before | 36,090° | A quarter turn past zero |
| After | 90° | A quarter turn past zero |

Going to A0 is now a quarter turn back.

**Where it is:** on the **A** card in the **Machine** step, as an orange link such as *Drop 100 turns*. It is there only when A is a
full turn or more from zero, and works when the machine is idle.

**When you'll see it:** after you spin the bar to sand it, or after a carve that was stopped part way. A carve that
finishes drops its own turns.

## Why not Zero A?

**Zero A** clears the number too, but it makes wherever the bar stands *now* the new zero. **Drop turns** keeps the zero you
had.

| Bar | Use |
|---|---|
| Fresh and round | Either one |
| Square | **Drop turns**. A0 must stay on a flat face |
| Part cut, to be carved again | **Drop turns**. The next cut must line up with the first |

## What "unwinds" means

Under the picture of the bar, **unwinds** marks one of the two spin buttons, **CCW** or **CW**.

**Drop turns** changes the *work* angle. Underneath it the controller keeps a *machine* angle, which still counts every turn
since it was switched on. The bigger that gets, the less finely the controller can place A:

| Machine angle | Smallest move of A |
|---|---|
| Under 250,000° (about 700 turns) | 0.016° or finer: nothing to think about |
| 500,000° | About 0.03° |
| 1,000,000° | About 0.06° |
| 2,000,000° | About 0.125° |

One carve is a few hundred turns, so it takes several in a row to matter. Sand the way marked **unwinds**, and the machine angle
comes back towards zero by itself. A carve that roughs **Conventional** and finishes **Climb** also
ends less wound up, since one takes back turns the other made.

If it has grown large, restart the controller between bars, then home if your machine can, and zero every axis again.
**Zero A** and **Drop turns** don't change the machine angle.

**How-to:** [Carve a model on a rotary axis](../how-to/carve-on-a-rotary.md) ·
**Reference:** [Rotary axis controls](../reference/machine-tab.md#rotary-axis)
