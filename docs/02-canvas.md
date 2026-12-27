# 2. The canvas

Chapter 1 drew two circles by typing a diameter and clicking. That is the easy case. This
chapter is about the rest: getting around a drawing, selecting exactly what you mean,
moving and sizing things precisely, drawing freehand, and reshaping a path point by
point.

Everything here happens in the **Design** step, and nothing here cuts anything — this is the
drawing half of the app. Cutting is chapter 4 onward.

---

## Getting around

| Action | How |
|---|---|
| Zoom | Scroll wheel or trackpad pinch, centred on the cursor |
| Pan | Two-finger swipe on a trackpad, middle-mouse drag, or hold **Space** and drag |
| Snap to grid | **G** toggles it — **Snap** in the bar over the canvas shows when it's on |
| Units | The **mm / in** toggle in the top bar |
| Bigger interface | **Ctrl +** and **Ctrl −** (**⌘ +** / **⌘ −** on a Mac) make everything bigger or smaller together, and the browser remembers it. A pinch zooms only the canvas and the 3D view, never the panels. |

The zoom buttons are at the bottom right of the canvas, and the grid spacing is in the bar at
its top left. The status bar along the bottom always reports the current mode, the stock, and
the machine rigidity — so if a click isn't doing what you expect, look at its left end first.
**Select** means clicks select; **Circle** means the next click places a circle. A drawing
tool also says what a click does in a hint at the top of the canvas.

The pointer shows what a press will do. Over a part you can drag it shows the move arrows
(not while dragging is locked). Over a selection handle it shows the direction that handle
resizes in, or a curved arrow for the rotate handle. Holding **Space** shows a hand.

The **mm / in** toggle changes only what you see and type. Millimetres are what the
project actually stores, so switching units never moves anything, never introduces
rounding, and a file saved by someone working in inches opens correctly for someone
working in mm.

---

## Selecting

Clicking is the obvious half. The part worth learning is the drag box, because it asks
one of two genuinely different questions and **the direction you drag chooses which**.

| Gesture | Selects |
|---|---|
| Click a path | That path — or the whole group it belongs to |
| Shift-click | Adds or removes one path from the selection |
| **Alt-click** | The single path *inside* a group, ignoring the group |
| Drag right → | Everything the box **touches** (dashed outline) |
| Drag ← left | Only what lies **wholly inside** it (solid outline) |
| **Select all on sheet** in the tool list, or **Ctrl+A** | Everything on the sheet you are on |
| Click empty canvas | Deselects |
| **Escape** | Deselects, or cancels whatever tool is armed |

The two box directions matter on a crowded drawing. *Everything this box runs across*
picks a row of parts out of a nest. *These, and nothing they overlap* picks one wheel out
from under the arbor crossing it. The outline tells you which you're about to get, and it
is the only thing on screen saying so:

| Dragged **right** → **dashed** box, takes what it touches | Dragged **left** ← **solid** box, takes only what's wholly inside |
|---|---|
| ![A dashed drag box over the polygon, clipping the top of the heart](images/02-dragbox-touch.png) | ![A solid drag box drawn around the star alone](images/02-dragbox-enclose.png) |
| Catches the polygon **and** the heart — the box crosses it | Catches the star only |

<!-- CROP · identical framing from two 1× full-screen captures, 525 px wide. -->

The test is on each object's bounding box, not its outline — so an L-shaped path counts as
touched by a box sitting in the crook of its own bounding box.

An enclosing box treats a group as one object: a group half inside the box is not
selected at all, rather than coming back as the handful of its parts that happened to
fall inside.

### The Objects tab

The **Objects** tab of the right panel lists everything in the project by name, which is the
reliable way to grab something small, something buried under something else, or one path
inside a group. **Shift-click** selects the rows between two; **Ctrl/⌘-click** adds a row or
takes it away; **double-click** a name to rename it. A group, an import, or what one Pattern
or Duplicate made is a folder: click it for all of it, or its arrow to see what is inside.

![The Objects tab: the list at the top, the Properties of the selected circle below it](images/02-paths-panel.png)

*Selecting a row in the list selects it on the canvas, and its properties appear
underneath.*

<!-- FULL APP · 1600 px wide. Objects tab, one of two circles selected. -->

---

## The Properties panel

Select something and its Properties appear at the foot of the right panel, under the lists, in two sections
that answer two different questions:

- **Shape** — *what this thing is.* A circle's radius, a gear's module and tooth count, a
  star's point count. These are the parameters the object was generated from, and editing
  one regenerates the object.
- **Transform** — *where it is and how big.* Centre, width and height, rotation angle.
  These are absolute: type `75` into CX and the object's centre goes to X 75, it doesn't
  move by 75.

A path that came from an SVG or the pen tool has no Shape section — there are no
parameters to recover, only geometry — so it shows Transform alone.

If a toolpath cuts what you selected, a **Cut by** line at the top names it, and **Held by**
says what keeps the part in place. Click either to open its form.

Below them:

- **Mirror X** / **Mirror Y** flip the selection about its own centre.
- **Resize from centre** decides whether dragging a corner handle grows the object
  outward from its middle or from the opposite corner. It rides with the object, so you
  can change your mind later.
- **Made by …** names the tool that made the path, such as Offset or Boolean, with **Edit** to
  reopen it on the settings it was made with. Treated corners have a line of their own, with
  **Edit** and **Remove**.

---

## Moving, scaling and rotating

Select something and handles appear around it.

| Handle | Does |
|---|---|
| Drag the object itself | Move |
| Corner handle | Scale — about the centre or the opposite corner, per **Resize from centre** |
| Edge handle | Scale in one axis only |
| The handle above the box | Rotate |
| **Shift** + corner handle | Scale evenly, keeping the proportions |
| **Shift** + edge handle | Skew (shear) instead of scale |

For anything that needs to be exact, type it into the Transform fields rather than
dragging. Dragging is for arranging; the fields are for dimensions.

> **A generated shape keeps its settings however you turn, stretch or mirror it.** Change a
> number in its Shape section afterwards and the new shape comes back at the same angle and
> in the same place.

**Gear, Escapement, Pendulum and Track refuse drag-scaling entirely** — they don't even
draw resize handles. Their size comes from module and tooth count, from the beat, or from
the piece they must connect to. Change those numbers in the Shape section instead.

---

## Groups

Select several paths and press **Ctrl+G** (or **Group** in the Properties) to tie
them together. After that, clicking any member selects the whole group, and they move,
scale, rotate and delete as one thing. The **Objects** tab shows them as one folder.

- **Ctrl+Shift+G** ungroups.
- **Alt-click** reaches a single path inside a group without ungrouping.
- Groups nest. Group a group with a shape, and ungrouping once gives you back that group
  and that shape — one level at a time, not a pile of loose paths.

---

## Constraints

A group ties parts together rigidly. A **constraint** does something different: it holds
one part a stated distance from another, and keeps it there as either one is edited. Four
holes 10 mm in from the corners of a mounting plate stay 10 mm in from the corners when
the plate is resized — or turned.

### Making one

1. Press **C**, or click **Constrain** in the tool list or in the Constraints section of the
   Properties.
2. Move over a part and its attachment points appear: a **square** at each corner, a
   **bar** at the middle of each edge, a **ring** at the centre, a **crosshair** at the
   centre of a round feature. The one a click would take turns amber.
3. Click a point on one part, then a point on another.

The constraint is created holding the distance the two parts **already** stand at, so
making one never moves anything — and the keyboard goes straight to its first number, so
you can type the figure you actually wanted without reaching for the mouse.

**Or drag the second part into place.** Instead of clicking the second point, press on it
and drag. The part moves with the dimension reading out live on the canvas, and letting go
creates the constraint holding wherever you dropped it. Grid snap, object snap and
**Shift** to lock an axis all work exactly as they do for an ordinary drag — so you can
dial an offset in by eye and then type the round number into the row.

The tool stays on, so a row of holes is two clicks each. **Escape** drops a half-made
constraint; **Escape** again — or **Finished** — leaves the tool.

![Four holes constrained 20 mm in from the corners of a plate, with the dimensions drawn on the canvas and one row each in the Constrain panel on the left](images/02-constraints.png)

*Four holes held 20 mm in from the corners of a plate. Each dimension draws as an L — the
X leg and the Y leg, each labelled beside its own leg — and each constraint is one line in
the panel. Resize the plate and the holes stay 20 in from the corners; the whole chain is
one **Constraints** row on the Objects tab.*

<!-- FULL APP · 1600 px wide. Constrain tool active, four X/Y constraints on the plate. -->

### The row

One line per constraint, in the Constrain panel:

| | |
|---|---|
| **X** and **Y**, or **Dist** and **∠** | The numbers being held. Type one and the second part moves. |
| the label itself | Click it to stop holding that number. The part is then free in that respect, and the greyed figure beside it goes on reporting what the parts currently stand at. Click again to hold it there. |
| **↻** | Hold the **angle between** the two parts as well, so the second turns when the first does. On by default. |
| the bin | Delete the constraint. The parts stay where they are. |

**X / Y** or **Dist / ∠** is set by the toggle above the rows and applies to
the next constraint you make. The toggle and the constraint rows appear only while the
Constrain tool is on; the rest of the time the section shows the Constrain button and a
one-line count of what holds the selected part (red if one of them is not being kept). X and Y is how a hole in the corner of a plate is
dimensioned; a distance and an angle is how a linkage, a bolt circle or a gear train is.

### A pattern moves as one

The holes of a pattern (its original and every copy) move together under a constraint,
without being grouped — so the pattern stays editable. A **circular** pattern also offers
its centre as a point to constrain: a crosshair at the middle of the bolt circle. Hold that
to the centre of a plate and the bolt circle follows the plate; reopen the pattern and
change the count or radius, and it comes back to the centre. Dragging one hole of a held
pattern drags the whole pattern.

Change the size or shape of a pattern's original (its diameter in Properties, or a resize)
and every copy is rebuilt to match, in the same step — one undo puts them all back.
Moving the original on its own leaves the copies where they are. A pattern made from
another pattern follows it too. Pattern a part together with the bolt circle held to it, and
the constraint between them still works: change its numbers and the bolt circle moves on the
original part, and every copy of the pair follows. When a pattern is selected (from its folder on the Objects tab), its original is
drawn in **green** on the canvas, so you can tell which one it is. If you have deleted one
of the copies, the pattern is not rebuilt automatically; reopen it and apply.

### Holding a part off the stock

With the Constrain tool on, the edges of the stock are points like any other: bring the
pointer to an edge and it lights up. Click a point on a part, then the edge (or the edge,
then the part), and the part is held where it stands. Press on the edge instead and drag,
and the part moves in or out from it with the distance reading live, the same as dragging
one part off another. The stock is **ground** —
nothing moves it, and a part pinned to an edge wins even over a drag, which is what makes
"20 mm in from the left, whatever else happens" mean what it says. An angle against an
edge means nothing (the point on the edge slides with the part), so a stock constraint
holds a distance only.

### What moves what

**There is no root.** Drag any part of a chain and the rest follow it — the solve starts
from whatever you just moved. Typing a number is the one case that has to pick a side: it
holds the first part and moves the second, and the arrowhead on the dimension line is what
says which is which.

The panel tells you the reach before you start: *"Dragging this moves 3 other parts with
it"*, *"Held in X — a drag moves it in Y only"*, or *"Held by its constraints — dragging it
will not move it."* It works this out over the whole chain: a hole tied to a plate that is
pinned to the stock is pinned too.

While you drag (or arrow-nudge) a part that is in a chain, the chain's dimensions are drawn
on the canvas for as long as the drag lasts, so a part that moves along with it is visibly
tied to what you are dragging.

Selecting any part of a chain shows **the whole chain** — every constraint in it, and the
stock constraints that hold it down — in the panel and on the canvas. Hover a row and its
dimension lights up amber on the canvas. While the tool is on, the first point you click
on a part switches the list to that part's chain, so you can follow a tree from part to
part without pressing Finished.

### Turned parts

Every number is measured in the **first part's own frame**, and every anchor is a corner
of that part's box measured the same way. So `X 10, Y 10` from a plate's top-right corner
means 10 mm in along each of *its* edges — rotate the plate and the holes go round with
it, still 10 in from the corners. The **↻** toggle carries that the last step: with it on,
the held part turns as well as moves, which is what a slot or a label needs and a round
hole does not care about.

Rotation only. Stretch the plate and a typed 10 mm is still 10 mm.

### When it refuses

> *Over-constrained in X: Plate, Hole 3 are held by more constraints than they have room
> to satisfy. Delete one.*

Two constraints fighting over the same freedom have no answer, so nothing is moved at all
— the rows involved turn red and the parts stay put. Delete one of them. A part can be
held off two different stock edges quite happily; what it cannot be is held to another
part *and* pinned to the stock in the same direction.

### Worth knowing

- **Dimensions are drawn on the canvas only while the Constrain tool is on**, and then
  exactly the ones the panel lists. Selecting a part to give it a toolpath does not cover
  the geometry in dimension lines.
- **Deleting a part deletes the constraints that named it**, in the same step — one undo
  brings back both.
- A constraint moves a **whole part**: a gear moves with its bore and spokes, a group
  moves as the group.
- Constraints are saved in the `.fkam` file.

---

## The pen tool

**Pen**, under **Draw** in the tool list, places points; the tool decides what curve runs through them.

- **Click** places a point.
- **Click-drag** in Bézier mode pulls out curve handles.
- **Shift-click** makes the incoming segment straight, whatever mode you're in.
- **Click near the first point** closes the path.
- **Escape** finishes it open — two points minimum.
- **Ctrl+Z** takes back the last point placed, without leaving the tool.

Five curve modes are in the tool's settings, on the left, and they change what the *same set of points* means:

| Mode | Gives you |
|---|---|
| **Lines** | Straight segments — a polyline |
| **Bézier** | Handles you pull out yourself; total control, most work |
| **Smooth curve** | A smooth curve through every point, computed for you (the default) |
| **Spline** | A smoother cubic spline through every point |
| **Arcs** | Fitted circular arcs — the one to use when the shape genuinely is arcs |

Except in Bézier mode you don't drag handles at all; you place points and the curve
follows. Change mode after the fact and the same points give a different path.

![The Pen tool in Bézier mode: three points placed on the stock, and a dashed line from the last one to the cursor with its length, 89.44 mm](images/02-pen-tool.png)

*Drawing with the pen. The curve types are in the panel on the left, and the dashed
line to the cursor shows how long the next segment will be.*

<!-- FULL APP · 1600 px wide. -->

---

## Point editing

**Double-click any path** to edit it point by point. This works on anything — a pen path,
an imported SVG, a shape you drew.

| Action | Does |
|---|---|
| Drag an anchor | Moves the point and both its handles |
| Drag a handle | Reshapes the curve without moving the point |
| **Alt-click** a point | Toggles it between a corner and a curve |
| Click a segment | Inserts a new point there |
| Hover a point + **Delete** | Removes it — the point under the cursor turns red |
| **Escape**, or click away | Commits and exits |

![A heart in point-edit mode: anchor points on the outline, handle lines and grey handle dots, the first point drawn in white](images/02-point-edit.png)

*Anchors sit on the path; the grey dots on stalks are the Bézier handles that set the
curve into and out of each one. The first point is drawn in white, so you can always tell
where the path starts — which matters when you care where a cut begins. The hint above it names
the gestures, and the status bar reads **Edit Points** until you finish.*

<!-- CROP · canvas plus the hint banner, from a 2× capture, downscaled to 525 px wide to match the dragbox pair above. -->

**Ctrl+Z inside a point-edit session undoes just that session's edits**, one at a time,
before it starts eating anything else. You can go into a path, make a mess, back out of
it, and leave without having disturbed the rest of the project.

---

## Reshaping with Modify

The **Modify** group, in the tool list's **Draw** half, makes new geometry from existing
geometry rather than cutting anything. The same tools are under **Modify** in the bar at the
bottom of the canvas when something is selected, and on **E**. Most are re-editable
afterwards: select the result, and **Made by … Edit** in its Properties reopens the form on
the settings it was made with, so you can change your mind rather than undoing and redoing.

| Tool | Does | Needs |
|---|---|---|
| **Align** | Lines parts up with each other or the sheet, and spaces them evenly or by an exact gap. Each button acts at once | One or more paths |
| **Boolean** | Union, intersect, subtract | Two or more overlapping paths |
| **Weld** | Joins the ends of open paths into closed shapes, which replace them. Not re-editable: undo to change it | One or more open paths |
| **Revolve** | On rotary stock: spins a line about the bar's centreline into a 3D model that follows the line — [chapter 15](15-rotary.md#make-a-model-from-a-line) | One line |
| **Offset** | Grows or shrinks a path by a distance, with round, miter or square corners | One or more paths |
| **Pattern** | Linear grid or circular array | One path or group |
| **Nest** | Packs parts onto the stock — [chapter 9](09-nesting.md) | One or more closed shapes |
| **Corners** | Applies a corner treatment to the corners you pick | One path |
| **Along Path** | Lays text along a path | A text and a path |
| **Duplicate** | Stamps copies of the selection wherever you click (Ctrl/⌘+D) | One or more paths |
| **Trace** | Turns a picture into paths — its own section, [below](#tracing-a-picture) | An imported image |

### Boolean

Select two or more paths and pick **Union** (merge them), **Intersect** (keep only where
they overlap) or **Subtract** (cut the rest away from the first).

Selection order decides the result for Subtract, and it's *pick* order, not stacking
order: the path you clicked first is kept, the others are cut away from it. The form's
path list is labelled to match — **primary (kept)** for the first pick, **tool (cut away)**
for the rest — so you can see which way a subtract will go before applying it.

The result is a new path; the sources aren't deleted, only hidden, so nothing is lost if
you undo. Select the result and click **Edit** beside **Made by Boolean** in its Properties to
swap the operation — union to subtract, say — without re-picking the sources.

Toolpaths on the sources move to the result and are generated again. The same cut on two sources
becomes one; different cuts all move, so look them over: a pocket that cleared one small source
now clears the whole result. Holding tabs stay where they were, except on a line the boolean
removed. The status bar says what moved, and one undo puts it all back.

![The union of a rectangle and a circle: one outline, selected, its Properties reading Made by Boolean with an Edit button](images/02-boolean.png)

*A rectangle and a circle after **Union**: one outline, selected. The two sources are
hidden rather than deleted: they are still listed on the Objects tab, and **Edit** beside
**Made by Boolean** reopens the form to change the operation.*

<!-- FULL APP · 1600 px wide. -->

### Offset

Select one or more paths and set a **distance** in mm — positive grows the path (outset),
negative shrinks it (inset) — and a **corner style**: **miter** (sharp corners, the
default), **round**, or **square**. Offsetting several paths at once applies the same
distance and style to each, producing one result per source, all editable
together.

Miter is tuned to keep genuinely sharp points sharp — a star or a gear tooth doesn't get
its tips squared off the way a naive miter limit would — while still capping anything
close to a spike. An inset larger than the shape collapses it to nothing, which the form
reports as an error rather than silently returning an empty path.

![A five-point star outset 10mm with Round corner style, the rounded outline following the star's points](images/02-offset.png)

*A 10 mm Round outset. Round is the style that shows most clearly on a point — Miter
would carry the star's own corner out to a sharp tip instead.*

<!-- FULL APP · 1600 px wide. -->

### Pattern

Select one path (or a group) and choose **Linear** or **Circular**.

- **Linear** lays out a **Rows × Cols** grid with an **X Gap** and **Y Gap** between
  neighbouring copies — the space between them, not centre to centre. The original
  is row 0, column 0 of the grid and stays exactly where it is; the tool adds the rest
  around it.
- **Circular** arrays copies at a **radius** from the selection's own centre, over a
  **Start° / End°** angle — 0–360 for a full ring, narrower for an arc. **Rotate
  items** turns each copy tangentially, the way spokes point away from a hub, instead
  of every copy keeping the original's orientation.

A copy is the real shape it was copied from, not a flattened outline — a patterned gear
keeps its module and tooth count re-editable, and a patterned group stays one group per
copy rather than merging into the group being patterned. Reworking the count afterwards
reuses existing copies where it can, so anything already built on one of them (a drilled
hole, an assigned operation) keeps working; a copy deleted by hand stays deleted rather
than being resurrected by the next edit.

![A circular pattern of five hearts around a centre point, each one rotated to point outward](images/02-pattern.png)

*Circular, count 5, radius 30 mm, a full 360° ring. With Rotate items checked, each
heart is rotated to point away from the centre rather than all five sharing the
original's orientation.*

<!-- FULL APP · 1600 px wide. -->

### Duplicate

Select what you want copied and click **Duplicate**, or press **Ctrl/⌘+D**. Copies of the
selection follow the mouse, held by their centre, and each click places one. Keep
clicking to place as many as you need. Press **Esc**, **Ctrl/⌘+D** again, or pick
another tool to finish.

![The tool list with Duplicate at the end of the Modify group, and a hexagon with notched corners selected on the canvas](images/02-duplicate-button.png)

*Duplicate is the last tool under **Modify**, and in the bar at the bottom of the canvas.
With nothing selected the form asks for a selection; with one, it starts placing copies
straight away.*

<!-- FULL APP · 1600 px wide. -->

The copy snaps the way a dragged part does: corner onto corner, edges and centres into
line with other parts, equal spacing, then the grid. It snaps to the original too, so
butting a copy against the part it came from is one click. That's how a row of
hexagons tiles edge to edge without any measuring.

![Duplicating a polygon: the original selected on the left, a dashed blue copy following the mouse to its right, lined up with it along a dotted guide, and the Duplicate form open on the left](images/02-duplicate.png)

*Placing a copy. The dashed copy follows the mouse; the dotted line shows it has snapped
into line with the original. Click to place it, Esc to finish.*

**Copies stay linked to the original.** Change the original's shape in any way — its
diameter, a resize, a gear's teeth, rounded corners, a boolean re-run, a point edit — and
every copy changes to match, each staying where you put it, at whatever angle you turned it
and mirrored if you mirrored it. Moving or rotating the original moves no copy. Select a
copy and the original it follows is outlined in **green**; select an original and the copies
a change will reach are outlined **dashed**. Properties says the same: a copy shows
**Linked to …** (click the name to select the original) with an **Unlink** button, and an
original shows **N linked copies** with **Select**. Changing the
copy's own shape also unlinks it, so it keeps your edit. Copies made with Copy/Paste are never
linked.

<!-- FULL APP · 1600 px wide. -->

Each copy is the real thing, not a flattened outline. A duplicated gear keeps its module
and tooth count, a duplicated boolean is still a boolean you can reopen and switch from
union to subtract, and a group's copy is a group of its own. Holding tabs come with the
path, and a constraint comes along when both of its parts were copied. A copy keeps its
original's name.

Every click is one undo step. On the Objects tab, a click that copied one thing adds a row
like the original's; a click that copied several things adds a folder of them.

### Corners

**Corners** is the one worth knowing about before you need it. It offers **Outer Round**,
**Inner Round**, **Chamfer**, **Dogbone** and **None**, and you choose which corners get
it rather than treating them all.

**Dogbone** is the CNC-specific one. A round cutter cannot cut a sharp internal corner —
it leaves a radius, and a square peg then won't seat in the socket you just cut. A dogbone
overcuts a small circular notch into the corner so the mating part fits. Its radius field
asks for the **tool radius**, not a decorative size, because that is what decides how much
must be relieved.

![The same hexagon five times: Outer Round, Inner Round, Chamfer and Dogbone, and one left sharp, with the Corners form open on Dogbone](images/02-corners.png)

*One hexagon, each treatment, left to right: **Outer Round**, **Inner Round**, the untreated
original, **Chamfer**, and **Dogbone** at a 5 mm tool radius. Each was applied with no corners picked, so every
sharp corner on the path was treated.*

<!-- FULL APP · 1600 px wide. -->
---

## Tracing a picture

**Trace** turns an imported PNG or JPEG into paths you can cut — a logo, a piece of clip
art, a cartoon. Import the picture (**File → Import file…**), select it, and click
**Trace** under **Modify** in the tool list.

![The Trace form open beside an imported cartoon hippo on the stock, before tracing](images/02-trace-form.png)

*The form, opened on an imported picture. Nothing has been traced yet — the picture is
still the only thing on the canvas, and the only row under Objects.*

<!-- FULL APP · 1600 px wide. -->

### The settings

| Setting | What it does |
|---|---|
| **Trace** | **Dark Areas** traces ink on a light background; **Light Areas** the reverse |
| **Trace As** | **Outlines** gives closed shapes, for pockets, V-carving and inlay. **Centerlines** gives one open path down the middle of each stroke, for a V-bit on a centerline profile |
| **Tones** | **2** traces one shape. **3** or **4** split the picture into that many brightness bands and trace each as its own layer — see [below](#tones) |
| **Threshold** | How dark a pixel must be to count. Leave **Auto** on unless the result is wrong; drag the slider and Auto turns itself off |
| **Smoothing** | **0** follows every pixel step with straight lines; higher gives smoother curves. Sharp corners stay sharp |
| **Ignore Specks Under** | Shapes and holes smaller than a square of this size are dropped |
| **Thicken Lines** | Widens every line by this much — so a tool fits inside it. Outlines only |

**What you see is what you get.** Under the settings, a preview shows the trace in black
and white, and the canvas shows the paths it would make, drawn exactly as they will be.
Move a slider and both update a moment later. Nothing is added to the drawing until you
press **Trace**; after that the button reads **Update Trace**, and pressing it again
replaces the paths with the new ones. Close the form without pressing it and the last
trace stays as it was.

After the first trace the picture is hidden so the paths can be seen. **Show Image**,
under the button, puts it back to compare against.

![The Trace form beside the traced hippo: Dark Areas, Outlines, 2 tones, the threshold over the picture's histogram, Thicken Lines +1 mm, with the black-and-white preview below and the traced outlines on the stock](images/02-trace-outlines.png)

*The hippo traced as outlines, lines thickened 1 mm. The threshold slider sits over the
picture's histogram, and **Auto** set it at 112. The preview under the settings shows the
trace in black and white.*

<!-- FULL APP · 1600 px wide. -->

**A speck takes the colour around it.** A light fleck in a dark area is filled in; a dark
fleck in a light area goes. JPEG noise, dust on a scan and the odd stray pixel all
disappear this way without leaving holes or islands behind.

### Which way to trace

Decide how the piece will be cut first — that decides the settings.

- **A filled logo or lettering** — Outlines, 2 tones. The result pockets, V-carves or
  inlays like any imported drawing.
- **Line art you want to pocket** — Outlines with **Thicken Lines** set to at least the
  diameter of the bit. A cartoon's lines are often only a millimetre wide once it is sized
  on the stock; nothing fits in that. Thickened, each line becomes a band the bit can clear.
- **Line art for a V-bit** — Centerlines, then a **Profile** on the **Centerline** cut side.
  Every stroke becomes a single groove.
- **A picture with shading** — 3 or 4 tones, for a stepped carve or an inlay in several
  woods.

A photograph is the case Trace does not suit. Its texture traces as thousands of specks
and wriggles; **[Photo V-Carve](06-vcarve-inlay.md#photo-v-carve)** is the tool for it.

### Tones

With **Tones** at 3 or 4 the cuts are chosen from the picture, and the form says where
they fell. Each tone becomes its own layer — **Tone 1**, **Tone 2** … — drawn in its own
colour. With the whole trace selected, the **Select Only** bar at the top of a toolpath's form
shows a button for each tone; click one to narrow the selection to that tone.

![A three-tone trace of the cartoon hippo with lines thickened 3.3 mm: blue Tone 1 bands for the black lines, red Tone 2 outlines round the grey shading, and the black, grey and white preview in the form](images/02-trace-tones.png)

*Three tones, Thicken Lines +3.3 mm. Blue is Tone 1 — the black lines,
thickened into bands. Red is Tone 2 — the grey shading. The preview in the form draws
the same trace in black, grey and white.*

<!-- FULL APP · 1600 px wide. -->

Tone 1 is the darkest (the lightest, for a light trace), and **the tones nest**: Tone 1
lies inside Tone 2, which lies inside Tone 3. That is the shape a stepped carve wants —
pocket Tone 2 shallow, then Tone 1 a step deeper, and the darkest parts of the picture end
up deepest. Where two tones share an edge it is the same curve in both, so their outlines
never cross. To cut one tone on its own, select it together with the tone inside it:
Pocket and Inlay treat the inner tone's shapes as islands.

**Auto finds the lines in a cartoon.** A cartoon is three tones even at Tones 2 — black
lines, grey fill, white background — and the obvious split, white from everything else,
would trace the whole body as one blob with the lines lost inside it. Auto spots the
middle tone and cuts below it, so Dark traces the linework; Light cuts above it and traces
the whole silhouette.

**Thicken Lines is the bit size, for every tone.** The soft edge of a black line is a
pixel of grey all the way along it, so on its own the grey tone would get a hair-thin rim
round every line — a gap no bit fits into. With Thicken on, any part of a tone narrower
than the Thicken amount is dropped, so every tone that remains can actually be cut.

### Centerlines

Centerlines trims the short stubs that thinning leaves at line ends and sharp corners, and
the Smoothing slider smooths away the pixel steps, so the paths come out clean and meet at
junctions. **A solid area comes out as its middle line** — a filled pupil becomes a short
stroke inside the eye. For a picture with large solid areas, use Outlines.

### Cutting it

![The hippo trace with pocket toolpaths filling the traced regions in cyan and an orange outside profile round the silhouette, the Profile form open](images/02-trace-toolpaths.png)

*The trace machined in 6 mm maple with a 1/8″ end mill: pockets on the traced regions
(cyan) and an outside profile (orange) to cut the hippo free.*

<!-- FULL APP · 1600 px wide. -->

![The carved hippo in maple, in the Simulate step's 3D view](images/02-trace-3d.png)

*The same job, simulated.*

<!-- FULL APP · 1600 px wide. -->

### Worth knowing

- **Update Trace replaces the paths.** The number of outlines changes with the settings,
  so the old paths are swapped for new ones rather than reshaped — a toolpath built on the
  old trace has to be generated again.
- **The trace stays where it was made.** Move or resize the picture afterwards and the
  trace does not follow; re-trace to bring it back over the picture.
- **The picture must stay a rectangle.** It can be moved, scaled and rotated, but not
  skewed.
- **There is a limit of 3000 outlines.** Past that the trace is refused with a message:
  raise **Ignore Specks Under** or move the threshold.

---

## Next

- **[3. Stock, origin and tools](03-stock-and-tools.md)** — the tool library, feeds and speeds
- **[4. Operations](04-operations.md)** — turning geometry into toolpaths
