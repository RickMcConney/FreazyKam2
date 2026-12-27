# 1. Quick Start — your first part

We are going to make a **coaster**: a 100 mm disc with a shallow recess in the face,
cut from 12 mm stock and held in by tabs so it doesn't fly off the table on the last
pass.

It is a small job, but it uses every part of the app you will use on every job after
it — stock setup, the tool library, two operations, the simulator, and export. Allow
about twenty minutes.

> **Prefer to watch first?** The same coaster is a [4-minute video](https://youtu.be/XWXQmcoXm5g), narrated, with
> captions. It shows an older layout of the app; the steps are the same. This chapter goes
> into more detail on each step.

> **What you need:** a browser. Nothing to install, no account. Work is saved to your
> own computer as a `.fkam` file when you ask for it. (No internet in the shop? You can
> [install it and use it offline](#install-it-and-use-it-offline).)
>
> **The finished project is [`01-circles.fkam`](01-circles.fkam)** — download it and use
> **File → Open…** if you get stuck, or to compare against what you built. Build it
> yourself first, though: the point of this chapter is the doing.

---

## The app at a glance

Open the app and this is what you get — an empty project on a default piece of stock.

![The app on opening: the tool list down the left with the stock at its head, the stock on the canvas, the Objects and Program tabs on the right](images/01-empty.png)

<!-- FULL APP · 1600 px wide, downscaled from the 2800 px capture. Default state,
     Design step, nothing drawn. -->

Five regions, and everything in this guide happens in one of them:

| Region | Where | What it's for |
|---|---|---|
| **Top bar** | across the top | **File** and **Workshop** menus, the project name, the three steps (**Design · Simulate · Machine**), undo / redo, search, the mm ⇄ inch toggle, theme, **?** help, and **Export G-code** |
| **Tool list** | down the far left | The stock, then the **Draw** / **CAM** switch: **Draw** shows the drawing tools (**Draw** and **Modify**), **CAM** the cutting ones (**Toolpaths**, **Hold-down**, **Job**). **Select all on sheet**, **Measure** and **Constrain** are there in both. It folds to its icons. While you set up something new, its settings or form take the list's place; **×** brings the tools back |
| **Canvas** | the middle | Your geometry and toolpaths, in millimetres, with X0 Y0 marked. A bar at the top left holds the sheet, snap, grid and drag lock; the zoom buttons are at the bottom right |
| **Right panel** | down the right | Two tabs: **Objects** (everything in the project) and **Program** (the toolpaths in cut order, with their times). The **Properties** of what you select open under them, and the preflight line is at the foot. A toolpath you open from the Program takes the lists' place until you close it |
| **Status bar** | along the bottom | The current mode and what a click will do, the cursor position, the grid, the stock, and your machine |

### The tool list is the menu for everything

Every job is a matter of picking something from the tool list:

- The arrow on the shape tile opens a grid of **Shapes** and **Parts** to draw — see [below](#the-shapes-and-parts-picker).
- **CAM** at the top of the list shows **Toolpaths**, the ten ways of cutting: Profile, Pocket, Drill,
  V-Carve, Surface, Inlay, Trochoidal, Photo V-Carve, 3D Profile, Fluting. **Select
  geometry first, then pick one.** The same list is one click away in the bar that appears
  at the bottom of the canvas when something is selected (**Add toolpath**).
- **Modify**, in the Draw half, changes geometry rather than cutting it: Boolean, Weld,
  Offset, Pattern, Nest, Corners, Along Path, Trace, Duplicate.
- **Hold-down** holds Tabs and Holding Strips; **Job** holds Double-Sided and Tiling. Both
  are in the CAM half.

**Clicking a tool opens its form on the left, in place of the tools.** Fill it in, press the
button at its foot, and close it with the **×** in its header. That one gesture —
*select something, pick a tool, fill in the form, close it* — is the whole app. The rest
of this chapter does it four times.

> Switching to **CAM** also locks dragging, so parts stay put while you set up the cuts.
> **Draw** puts the lock back as it was.

> Nothing is offered that can't work: an operation only lists tools from your library
> that can actually make the cut, and one needing a closed shape says so rather than
> failing later.

### The shapes and parts picker

The shape tile under **Draw** shows the shape picked last. Its arrow (or **S**) opens the grid of
them all, in place of the tools:

![The Shapes and parts picker in place of the tool list: twelve shapes from Rectangle to Maze, and under them twelve parts from Board to Clock](images/01-shapes.png)

<!-- FULL APP · 1600 px wide. Shapes and parts picker open, nothing drawn. -->

| Group | What's in it | |
|---|---|---|
| **Shapes** | Rectangle · Rounded rectangle · Sign · Circle · Ellipse · Polygon · Star · Heart · Slot · Shield · Spirograph · Maze | Everyday geometry, each with its own settings; Spirograph and Maze are computed from a rule rather than drawn |
| **Parts** | Board · Gear · Cam · Ratchet · Escapement · Pendulum · Track · Box · Finger joint · Dovetail · Bowtie · Clock | Working mechanisms and joinery, not lookalikes — a gear is a true involute profile, a joint is fitted to your board's thickness and your bit, and the clock is a whole going train solved from the beat |

Click one and its settings open in place of the picker. Text has its settings there too.
The hint at the top of the canvas names the tool and says what the next click will do. **The tool stays on**, so each click places another, and the last one
placed has its **Properties** in the right panel. Press **Esc**, or the **×** above the settings, to stop.

> **Gear, Escapement, Pendulum and Track ignore drag-sizing.** They are placed at the
> size their own settings give them — a gear's size comes from its module and tooth
> count, a pendulum's from the beat you want, a track piece's from what it has to connect
> to. Dragging cannot make a gear that meshes wrong.

---

## 1. Set up the stock

Before anything else, tell the app what is on your table. The stock is the reference
everything else is measured from — cut depths, the origin, the simulation, and the
warnings you get at export.

Click the stock at the top of the tool list, where its material and size are shown. The
**project settings** open: the stock, its origin, its material and the job, all saved with
the project.

Under **Stock**, set:

| Field | Value |
|---|---|
| Width (X) | `150` |
| Height (Y) | `150` |
| Thickness (Z) | `12` |

Under **Origin**, click the point on the stock where X0 Y0 sits. The bottom-left corner is
the default and is what most hobby machines are jogged to. Leave **Z0** on
**Top of stock** — Z0 at the surface, cuts going negative, which is what you get when
you zero the bit on the workpiece with a touch plate or a piece of paper.

Under **Material**, choose the wood you are actually cutting. It is not cosmetic: the
material's cutting resistance feeds the automatic feeds and speeds, and it drives the chip-load
warnings later.

Close the settings with the **×**.

![The project settings: a Stock card with the size, an Origin card with bottom left picked and Z0 on Top of stock, the materials with Plywood picked, and the Job card](images/01-setup-stock.png)

*Stock, origin and material — everything else in the project is measured from these.*

<!-- CROP · the project settings sheet. -->

**Working in inches?** Click **in** in the top bar and type inches instead. It changes
what you see and type, never what is stored, so you can flip back and forth at any time
and share the file with someone working in mm.

---

## 2. Draw the coaster

1. Click the arrow on the shape tile in the tool list, then **Circle**.
2. Set **Diameter** to `100` in the panel that takes the tool list's place.
3. Click once in the middle of the stock on the canvas.

The circle is placed at the size you typed, centred on where you clicked, and its
**Properties** open at the foot of the right panel. (You could also have dragged to size it by eye —
click places at the typed size, drag sizes interactively.)

Now the recess. The Circle tool is still on:

1. Click again on the *same point*. Because a click always centres the shape on the
   cursor, the two circles come out concentric.
2. In **Properties**, change the new circle's **Ø** to `80`.
3. Press **Esc** to stop drawing.

You now have two paths. Click either one and check **CX** and **CY** both read `75`; type
them if not.

> **From centre** is about *dragging*, not clicking. Tick it in the Circle's settings and a
> drag grows the shape outward from where it started instead of running corner to corner —
> drag repeatedly from one point and you get concentric shapes without measuring.
> **Resize from centre** in Properties makes the shape resize about its middle afterwards.

![Two concentric circles on the stock, the inner one selected with its Properties open on the right, both listed under Objects](images/01-two-circles.png)

*Both circles are still shapes, not frozen outlines — Properties gives you back the
diameter for the life of the project.*

<!-- FULL APP · 1600 px wide, downscaled from the 2800 px capture. -->

---

## 3. Check your tool

Open **Workshop → Tool library**. The library ships with a starter set of cutters and is
saved both with the project and in your browser between sessions.

Find the **1/4" end mill**, or add one with **New tool**. What matters for this job:

| Field | Means |
|---|---|
| Diameter | The cutting diameter. Everything the CAM does is offset from this |
| Flutes | Used with RPM and feed to work out chip load |
| RPM / Feed / Plunge | Starting numbers — leave **Auto Feeds** on in the project settings and the app sets them per cut |
| Max depth | The deepest this tool may ever cut — its usable flute length. Ask for more and the depth field warns *Exceeds tool Max Z* |

**An operation only lists the tool types that can do its job.** Pocket offers end mills,
bull noses and ball noses; V-Carve offers V-bits and tapers; Photo V-Carve offers only
V-bits. So if a cutter you expected isn't in the list, it is the wrong *type* for that
operation — not the wrong size. Max depth never hides a tool; it warns you in the depth
field instead. (Once you've imported a maker's catalogue, its bits are a **Browse
library…** away at the bottom of the list — see
[chapter 4](04-operations.md#choosing-a-tool-from-another-folder).)

Close the library with its **×**.

---

## 4. Pocket the recess

Select the **inner (80 mm) circle** on the canvas.

Click **Add toolpath** in the bar at the bottom of the canvas, then **Pocket**. (Or switch
the tool list to **CAM** and click **Pocket** there.)

Set:

| Field | Value | Why |
|---|---|---|
| Depth | `3` | A 3 mm recess |
| Start Z | **Auto** | Starts at the top of uncut stock |
| Clearing: tool | 1/4" end mill | |
| Clearing: Strategy | **Auto** | Picks per area — raster in the open, contour around anything in the way |
| Clearing: Step Down | leave as offered | Derived from the tool and material |
| Clearing: Direction | **Climb** | The normal choice on a router in wood |
| Clearing: Allowance | `0` | No finishing pass on a coaster recess |
| Finishing | **None** | |

The clearing tool's settings fold under its name and still list their values; click them
to open the fields.

Click **Generate Toolpath**.

The toolpath appears on the canvas, and a row for it appears on the **Program** tab in the
right-hand panel, with its run time. Close the form with its **×**.

![The generated pocket toolpath filling the inner circle, with a Pocket tag on the circle's row under Objects](images/01-pocket-toolpath.png)

*The auto strategy rasters the open ground and contours the boundary.*

<!-- FULL APP · 1600 px wide. -->

---

## 5. Add holding tabs

If we cut the outline now, the coaster comes free on the last pass and gets thrown by
the cutter. Tabs are small bridges of uncut material that hold the part in place until
you cut them with a chisel.

Select the **outer (100 mm) circle**. In the tool list, click **CAM**, then
**Tabs** under **Hold-down**.

| Field | Value |
|---|---|
| Count | `4` |
| Length | `8` |
| Height | `2` |

Click **Apply Tabs**. Four tabs appear on the circle, evenly spaced. Drag any of them
along the path to move it — put them where you would rather have the cleanup work.

Tabs are attached to the path, not to an operation, and the path's row under **Objects**
shows how many it has. Any profile cut on this path will honour them.

---

## 6. Cut the outline

With the **outer circle** still selected, click **Add toolpath**, then **Profile**.

| Field | Value | Why |
|---|---|---|
| Cut Side | **Outside** | The line is the finished edge of the part, so the tool must run outside it |
| Depth | `12.5` | Slightly past the 12 mm stock so the part separates cleanly |
| Start Z | **Auto** | |
| Tool | 1/4" end mill | |
| Step Down | leave as offered | |
| Direction | **Climb** | |
| Allowance | `0` | |
| Ramp In | **On** | Enters each pass on a slope instead of plunging straight down |

**Cut side is the field to get right.** *Outside* leaves the part at the size you drew.
*Inside* is for holes — the drawn line is the finished wall of the hole. *Centerline*
runs the tool's axis down the line, which is what you want for a groove, and takes half
the tool width off each side of your geometry.

Click **Generate Toolpath**. Under the depth, a note says *0.50 mm past stock bottom*:
that is what you asked for.

![The Profile form open: Outside, depth 12.5, the outside profile round the outer circle with four tabs, the pocket inside](images/01-profile-tabs.png)

*The four breaks in the outer path are the tabs — the material that holds the coaster
in the sheet until you cut it out by hand.*

<!-- FULL APP · 1600 px wide. -->

---

## 7. Check the order

The right-hand panel lists the project two ways, on two tabs, and they are not the same thing:

- **Objects** is your *document* — one row per thing in the project: the two circles,
  each with a tag for the toolpath that cuts it, and the tab count. Click a row to select
  the thing and see its Properties.
- **Program** is your *program* — one row per toolpath, **in the order the machine runs
  them**, which is the order they are written to G-code, with how long each takes. Click a
  row to reopen its form.

On the **Program** tab you should see **Pocket** then **Profile**. That order matters: cut the
recess while the coaster is still solidly attached to the sheet, and cut it free last. If
they are the other way round, drag the Pocket row above the Profile row.

Toolpaths that share a tool sit under one header with that tool's name and total time,
and a **Tool change** line separates the runs, so you can see at a glance how many times
you will be at the machine swapping bits. Under the rows, the program's time is
split into cutting, rapids and tool changes. At the foot of the panel the **preflight**
line says whether anything needs a look, such as a cut that runs after its part was cut
free; click it to read the checks.

---

## 8. Simulate it

Click **Simulate** at the top of the window.

The 3D view plays the program, removing material from a solid block, so you see what the
part will actually look like. The G-code runs down the left as it goes. Click **2D** at the
top of the view to watch the same run from above, with a cut trail behind the tool.

The player sits along the bottom:

- **Play / Pause** — or the spacebar
- **⏮** and **⏭** — back to the last tool change, on to the next one, or to the start and
  end. The **←** and **→** keys go one operation at a time
- The **timeline** — scrub anywhere in the program; the coloured stretches are the
  operations, and amber marks show the tool changes
- **1× 5× 20× 100×** — playback speed

The readout above it shows the current **line number**, **X Y Z**, the **feed** and the
**spindle** speed, with the elapsed and total cycle time beside the timeline. That time
estimate is worth a look before you commit an hour of spindle time. On the right, the
**Simulation** panel shows the operation running, its chip load, and the checks.

In the 3D view, the buttons along the top toggle **Toolpaths**, **Tool**, **Stock**,
**Chip load**, **Shapes** (your drawing), **Axes** and **Follow tool**.

![The 3D view part way through the run: the recess cut, the cutter part way round the outline](images/01-sim-3d.png)

*Paused part way through the profile. The recess is cut and the cutter is on its way round
the outline, so you can see exactly how much of the job is left. The chip load on the
right reads green — the sweet spot.*

<!-- FULL APP · 1600 px wide. Paused mid-profile with the tool visibly engaged and both
     cut and uncut material in frame. -->

What the simulation proves is that the toolpaths do what you meant. It does not know
whether your machine is trammed, whether the stock is where you think it is, or whether
the bit is sharp. Click **Design** (top bar, or the button at the foot of the Simulation
panel) to go back to drawing.

---

## 9. Export the G-code

Open **Workshop → Post-processor** and check the active profile is right for your
controller. **FluidNC (mm)** is the default; **Grbl**, **grblHAL**, **LowRider**,
**LinuxCNC**, **Mach3**, **UCCNC** and a **Generic** profile are built in too. Any profile,
built-in included, can be edited — a built-in carries a **Reset** button that puts it back
to factory defaults, so you can experiment without losing the original. To keep both,
duplicate a profile and edit the copy.

Click **Export G-code** at the top right. Before writing anything, the app runs a
preflight check and shows you the result as a **G-code review**:

- Operations that failed, or that were edited after their toolpath was generated and
  are now stale
- Toolpath that runs outside the stock, or past your machine's table travel
- A cut that goes through the stock — expected here, which is why the tabs are there
- Tool changes and spindle-speed commands your controller may not act on
- Feeds and speeds that put chip load outside a safe band for the material

Warnings do not block you — the button reads **Export anyway** — but read them. They
are the last thing standing between a mistake and a broken cutter.

The review also summarises the job before you commit to it: the post-processor and
output units, where X0 Y0 and Z0 are, the stock, the number of operations, the estimated
run time, the deepest cut, and every tool the program calls for. Read the origin lines
against how you actually zeroed the machine — that is the mistake this panel exists to
catch.

If the job uses **more than one tool**, a **Split into one file per tool change** option
appears. Tick it and a **File prefix** box appears with it, and the button changes to
*Export N files* — one each time the tool changes, so you load a bit, run its file, and
stop cleanly rather than trusting your controller's tool-change handling. Our coaster uses
a single tool, so neither option is offered.

Click **Export anyway**. The `.gcode` file lands in your downloads.

![The G-code review: a note that the 12.5 mm cut goes through the 12 mm stock, then the machine, stock, job and tool summary](images/01-export-preflight.png)

*The last check before the file leaves the app. The one note is the cut through the
stock, which the tabs are there for. Read the origin lines against how you zeroed the
machine.*

<!-- CROP · the dialog only, native 2×, capped at 700 px tall. -->

---

## 10. Save the project

Open **File → Save as…** (`Ctrl+S`, `⌘S` on a Mac) and give it a name. You get a `.fkam`
file — the whole project: geometry, tools, stock, operations and all.

`.fkam` keeps the *objects*, not just their outlines. Reopen this file and the coaster
is still two circles with editable diameters, the tabs are still tabs, and the pocket
still knows it is 3 mm deep. Exported SVG and G-code are one-way; the `.fkam` is the
one to keep.

Meanwhile the app keeps your work in this browser as you go — the note beside the project
name says so — and if the browser closes on you before you save, it offers to **restore
unsaved work** next time it opens.

Open [`01-circles.fkam`](01-circles.fkam) alongside yours if you want to check your work —
same stock, same two circles, same tabs, same two operations.

---

## Install it, and use it offline

FreazyKam is a web app you can **install** (a PWA). It then opens in a window of its own, from
your Applications folder, Start menu or Dock, and works with **no internet** — handy when the
shop has none. It is optional: everything in this guide works the same in a browser tab.

**Chrome or Edge**

1. Open [FreazyKam](https://freazykam.com/app/).
2. Click the **Install** icon at the right of the address bar. No icon in Chrome? Open the
   **⋮** menu and choose **Cast, Save and Share**, then the install option.
3. Click **Install**.

**Safari on a Mac** (macOS 14 or later): open FreazyKam, choose **File → Add to Dock**, then
click **Add**.

**Firefox** on a computer may not offer an install. FreazyKam still works offline there, in an
ordinary tab.

### Before you go offline

Open FreazyKam once **with** internet, in the browser or installed app you'll use in the shop,
and wait a moment. The first visit downloads about 20 MB, and the status bar says *FreazyKam
can now open without internet* when it is done. After that, drawing, toolpaths, the simulator
and G-code export all work offline. So does running the machine: FreazyKam talks to it over
your own network, not the internet. Only the help and guide pages need a connection.

- **Your work stays in that browser.** Tools, settings and unsaved work don't follow you to
  another browser or computer, and the Safari app starts empty. Save projects as `.fkam`
  files, and move your setup with a
  [settings file](03-stock-and-tools.md#your-settings-in-a-file).
- **Updates wait for you.** When you're online and a new version is ready, the status bar shows
  **Update ready, reload**. Nothing changes until you click it. While a machine is connected it
  can't be clicked: finish the job and disconnect first.

The same steps are in the help, under
[Install FreazyKam and use it offline](../help/how-to/install-the-app.md).

There is also a [desktop app](../help/how-to/install-the-desktop-app.md) for Mac, Windows and Linux. It connects to a FluidNC
controller with no relay file.

---

## What you just learned

Every job in this app is the same five moves:

1. **Set the stock** — dimensions, origin, material
2. **Draw or import the geometry**
3. **Pick geometry, add a toolpath, generate** — repeat per feature
4. **Order the operations** on the **Program** tab, and simulate
5. **Preflight and export**

Everything else — v-carving, inlay, 3D surfacing, gears, nesting — plugs into step 3.

## Next

- **[2. The canvas](02-canvas.md)** — draw and edit geometry with more control
- **[3. Stock, origin and tools](03-stock-and-tools.md)** — feeds, speeds and the tool library in depth
- **[5. Profiles and pockets](05-pockets.md)** — the five pocket strategies and when each wins
