# 15. Turning a bar: rotary work

A **rotary** holds a round or square bar and turns it under the bit, so a shape can be carved all
the way round: a chess piece, a finial, a table leg. This chapter takes a pawn from a drawn line to
a finished program, then covers models you import.

![A pawn part way through its finishing pass in the 3D view, held in the chuck, with the roughed steps still showing towards the tail](images/15-rotary-sim.png)

*The simulator turns the bar under the tool, as the machine does.*

**You need** a rotary wired as a true **A axis**: a fourth axis, alongside X, Y and Z. A rotary that
borrows the X or Y motor isn't supported.

> **The program is written for FluidNC and other Grbl-type controllers.** They plan a degree of
> A as if it were a millimetre, and the feeds allow for that. A controller that counts it
> another way would run at the wrong speed. The built-in profiles need no changes. If your controller
> calls the axis B or C, write `B{a}` in the [post-processor's](10-export.md#whats-in-a-profile) move templates.

---

## Set up the bar

Click **Stock** at the top of the tool list, and switch **Flat board** to **Rotary**.

![The project settings with rotary stock: the bar's shape and sizes on the left, the origin along it on the right](images/15-rotary-stock.png)

| Setting | Meaning |
|---|---|
| **Shape** | Round or square |
| **Lies along** | The machine axis the rotary's centreline lies along, X or Y |
| **Length** | The whole bar, held ends included |
| **Diameter** / **Side** | A round bar's diameter, a square bar's side. Measure it |
| **Chuck end**, **Tail end** | How much of each end is held. Nothing is cut there |
| **Tailstock** | Off for a short piece held by the chuck alone. The last piece's top is then carved right to its middle |

The canvas now shows the bar **from the side**, with its centreline dashed and the held ends shaded.
Flat-board tools such as Pocket and Tabs are hidden, because they mean nothing on a bar.

**The switch won't move?** Toolpaths, tabs and setups made for one kind of stock don't work on the
other. A message says what to remove. Your shapes can stay.

### Where zero is

| | Where | Why |
|---|---|---|
| **Along the bar** | At the chuck end, the middle or the tail end. **In from it** moves it past the held part | The program ends by going back to it, so it must be clear of the chuck |
| **Across the bar** | Always the centreline | The bit stays over the middle of the bar |
| **Z0** | The **Centreline** (default) or the **Stock surface** | The centreline stays right for a bar of any size |
| **A0** | Wherever you zero it | On a square bar, with a flat face up |

---

## Make a model from a line

**Revolve** spins half an outline into a solid.

1. With the **Pen**, draw one side of the shape beside the centreline: the pawn's edge, from its base
   to the top of its head. Press **Esc** to finish.
2. Select the line and click **Draw → Revolve**. The form says how big the model will be.
3. Click **Revolve**.

![Half a pawn's outline drawn above the centreline, and the model made from it on the bar](images/15-revolve.png)

- Start or end **on** the centreline for a point or a rounded tip. An end that stops short is closed with a
  flat face.
- The line must be **one path** and must not cross the centreline.
- A closed shape clear of the centreline makes a ring.

**The model follows its line.** Edit the line's points, and the model and its toolpath are made again.
**Edit line** in the model's Properties selects it.

## Or import one

**File → Import file…** takes an `.stl`. It is laid on the bar standing on its Z axis, after any models already
there, with room for the bit between them.

Select a model to change how it is held, under **On the bar** in Properties:

| Field | Does |
|---|---|
| **Model axis along the bar** | Which way of the model points from the chuck to the tail. Change it if the model lies across the bar. **Flipped** puts its other end at the chuck |
| **Length**, **Width** | Its size. The model keeps its proportions |
| **From chuck** | How far along the bar it starts |
| **Turn** | Turns it about the bar |

You can also drag a model along the bar. It always stays on the centreline.

**Fit to parts**, under Stock in the project settings, makes the bar just long and thick enough for the
models on it, with the **Margin** you choose. The length and the thickness are rounded up to the next 10 mm,
or the next half inch when the app is set to inches.

---

## Carve it

Click **CAM → Rotary Carve**. One operation carves every model on the bar. Hide a model to leave it out.

![The Rotary Carve form open beside the pawn's toolpath on the bar](images/15-rotary-carve.png)

| Setting | Meaning |
|---|---|
| **Passes** | **Around**: a spiral, the bar turning steadily, best for round pieces. **Along**: the bit runs the length of the piece, with the grain |
| **Direction** | For **Around** passes, set for each bit. **Conventional** pushes against the way the bar turns. **Climb** turns the bar the other way (see below) |
| **Stem Diameter** | The stem left at each end of a piece to hold it. Saw it off afterwards |
| **Finishing** | A taper, or a ball nose |
| **Roughing** | Usually an end mill. It takes the bar down in layers and leaves an **Allowance** on the outside for the finish. Flat bases and square shoulders it cuts to size itself, so a taper does not turn them into a cone |

A **taper** is a good finishing bit: it reaches down beside a tall part and still cuts fine detail. The form
warns when a bit is shorter than the deepest cut.

**Conventional or climb?** Both start on **Conventional**, which suits roughing: it holds any play in the belt or gears to one side.
**Climb** often leaves less fuzz on wood, but it pulls the bar along with the cut, so keep it to light finishing cuts and try it on scrap.
Roughing one way and finishing the other also leaves A wound up less, the more so the nearer the two are in turns. The bar reverses once, between the two, with the bit lifted.

**With no tailstock**, make the stems thick. Everything past the first piece hangs on them.

> **Roughing steps down beside a flat end.** Where the bit comes off the flat end of a model, it drops by
> up to one Step Down, at half feed. Keep the Step Down modest in hardwood.

**Undercuts can't be carved.** The bit always points at the centreline, so it can't reach under an
overhang.

Then **Simulate** it. The bar turns under the tool, and a rapid that would run into the wood shows red, as on
a board.

---

## Set up the machine

Do this once.

1. **Give the controller an A axis.** In FluidNC, that is an `a:` section in the config file, with its steps set
   per **degree**: motor steps per turn × microsteps × gear ratio ÷ 360. A 200-step motor at 16
   microsteps on a 6:1 rotary is 200 × 16 × 6 ÷ 360 = 53.333.
2. **Copy its speeds into the app.** In **Machine profile → Machine Motion**, set **A Max Rate** and **Accel A** from the
   same file. Run times and the carving feed depend on them.
3. **Check which way it turns.** On the **Machine** step, click **A+** and compare the bar with the picture beside
   the map, which is drawn from the tail end. If yours turns the other way, reverse the axis in the config. The
   wrong way carves a **mirror image**.

**Check your Z travel too.** With Z0 on the centreline, the bit has to lift by the bar's radius, plus
the safe height. On a square bar it is the distance to the corners.

---

## Run it

![The Machine step with a rotary: the A card beside X, Y and Z, the bar in its chuck with the CCW and CW buttons under it, the outline of the loaded job's pawn on the map, and the A jog buttons beside Z](images/15-rotary-machine.png)

1. Mount the bar, and zero **across** it on its centreline.
2. Zero **along** it where the **Job** card says.
3. **Z0:** lay the touch plate on top of the bar and press **Probe Z**. With Z0 on the centreline it allows for
   half the bar's size, so the size in the project settings must be the real one. By hand, zero on the
   centreline itself.
4. **A0:** a fresh round bar can be zeroed at any angle. Turn a square bar until a flat face is level on top, then press
   **Zero A**. **Start job** waits for that on a square bar.
5. **Run the program in the air first**, with Z zeroed well above the bar. Check that it turns the right way and
   clears the chuck and the tailstock.
6. Zero Z again, and start the job.

At a tool change, zero **Z** again for the new bit and leave X, Y and A alone.

### Keep the bar turning

For sanding or finishing, the **Machine** step can turn the bar on and on. Under the picture of the bar in its chuck, set the **rpm** and
click **CCW** or **CW**, as seen from the tail end. Click the same button again, or **STOP**, to stop it.

- You can change the speed or the direction while it turns. It stops for a moment first.
- The controller sets the top speed: `max_rate_mm_per_min` under `a:` in its config file, in degrees a minute. 3600 is 10 rpm,
  21600 is 60 rpm. The real speed is shown under the rpm, orange when it is less than you asked for.
- The other axes can't be jogged while it turns.
- **Sand the way marked "unwinds".** A carve winds A up, and the controller places A less finely the further it
  has turned from machine zero. Turning the other way brings it back. The bar never reverses by itself.
- Afterwards the **A** card may offer to **Drop** the turns. Do that before you run a job.
  [Why a rotary's turns add up](../help/explanation/rotary-turns.md) explains it.
- If the app is closed or loses the controller, the bar stops by itself within 15 minutes, not at once.

### If it stops part way

**Resume here** can't restart a rotary program. To run it again on the same bar:

- **Don't zero A again.** The bar has to stand where it was cut from.
- A winds up a turn for every pass, and is put right only when the program ends. The **A** card then offers to **Drop** the
  turns. It moves nothing and keeps the zero. Without it, the next job first unwinds them all.

---

## Good to know

- An AI assistant can't make rotary toolpaths yet.
- The file has no stock header for G-code viewers, which only know flat boards.
- Going back to a flat board gives you the board you had before.

---

## Next

- **[7. 3D work](07-3d.md)** — carving a model into a flat board
- **[12. Running the machine](12-machine.md)** — connecting, zeroing and running a job
