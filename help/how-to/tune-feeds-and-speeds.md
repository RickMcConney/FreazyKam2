# Tune feeds and speeds for your machine

The app works out feeds and speeds for you. Tell it about your machine once.

1. Click the stock at the top of the tool list and leave **Auto Feeds** on, on the **Job** card.
2. Open the [machine profile](set-up-your-machine.md): **Workshop → Machine profile**.
3. Under **Spindle & Rigidity**, set **Machine Rigidity** honestly:

   | Setting | Machine |
   |---|---|
   | Hobby (light gantry) | Light or 3D-printed frame, belts |
   | Light hobby | Entry-level aluminium extrusion |
   | Prosumer | Stiff hobby machine (default) |
   | Heavy / industrial | Steel frame, ballscrews |
   | Commercial CNC | Industrial |

4. Pick your **Spindle / Router**: Controller-set spindle (VFD / PWM), Manual / fixed
   speed, or your router: DeWalt, Makita, Kobalt, Kress and Bosch Colt are listed. For any other router or spindle, click
   **Manage spindles…** and add it to your spindle library, with the speed at each dial
   setting from the manual's chart; then pick it here. For a dial router, the app shows the **dial number** to set.
5. Set **Min Spindle** and **Max Spindle** to your spindle's real range. A dial router fills
   them in from its dial 1 and dial 6 speeds; lower the max if you don't want it run flat out.
6. Open **Machine Motion** and set **Max Feed Rate** to the fastest your machine moves without
   losing steps.

## Check the result

Simulate a job and watch the **chip load** reading:

| Reading | Do |
|---|---|
| 🟢 sweet spot | Nothing |
| 🔴 rubbing · too hot | Feed faster or slow the spindle |
| 🔵 chips too large | Feed slower or speed up the spindle |

These are starting numbers. Adjust for dull bits, knotty wood or weak clamping.

## Run one toolpath faster or slower

1. Open the toolpath from the **Program**.
2. At the foot of the tool's box, click the line with the feed and speed (**Adjust…**).
   The feeds and speeds open under it.
3. Type a **Feed**, **Plunge** or **Spindle** value, or drag a slider. The **chip load** gauge follows.
4. Click the line again (**Done**) to fold them away. What you set stays.

It applies at once, without Regenerate, and only to this toolpath and the others made by the same
Generate. The plunge goes with the feed until you type one of its own. With two tools, each has
its own line in its own box. The arrow beside a slider puts it back to normal.

They stay open for the next toolpath of the same kind, until you fold them. A changed feed or speed
shows in blue in the form.

**Related:** [Chip load explained](../explanation/chip-load.md) ·
[Chip load reference](../reference/chip-load.md)
