# 4. Operations

An **operation** is one toolpath: a tool, a piece of geometry, a depth, and the settings
that decide how the cutter gets from one to the other. A job is a list of them, run in
order.

This chapter is about the parts every operation shares — the shape of the forms, how the
program is ordered, where a cut starts in Z, and what happens when you change something
after the fact. The individual operations get their own chapters.

---

## The shape of an operation

Every operation is made the same way:

1. **Select the geometry** on the canvas.
2. **Pick the operation**: **Add toolpath** in the bar at the bottom of the canvas, or
   **CAM** at the top of the tool list and then its tile.
3. **Fill in the form** — it takes the tool list's place.
4. **Press Generate Toolpath.**
5. **Close the form** with the **×** to get the tools back.

The toolpath appears on the canvas and a row for it appears on the **Program** tab, on the right.
Click that row later and the form opens on the right, with the rest of the program as a strip
of icons beside it. Under the settings, every form shows the feeds and speeds it will use, the
chip load, and an estimate of the cut time. Type a feed, plunge or speed there, or drag the **Feed** and **Spindle** sliders, to run this
one toolpath slower or faster than its tool normally would. The **▷** beside the button simulates the job.

Nothing is
committed until you press the button: changing a field doesn't alter an existing
toolpath, and closing the form without pressing it leaves things as they were.

### Fields you'll meet everywhere

| Field | What to know |
|---|---|
| **Tool** | Lists only the tool *types* this operation can use (see [chapter 3](03-stock-and-tools.md#type-decides-where-a-tool-can-be-used)), from My Tools and tools you've used lately. **Browse library…** finds the rest — see [below](#choosing-a-tool-from-another-folder) |
| **Start** | Where in Z the cut begins — see [below](#start-height). Not on Trochoidal, Surface, Inlay or 3D Profile |
| **Depth** | Total depth of the cut, measured **down from the start height**, not from stock top. A length, or a [percentage of the stock](#depth-as-a-percentage-of-the-stock) |
| **Step Down** | How much each pass takes. Left alone it is derived from the tool, material and rigidity, and snapped to a whole division of the depth so the last pass isn't a sliver |
| **Direction** | **Climb** or **conventional** |
| **Stock allowance** | Material left on the wall for a finishing pass. Negative cuts *past* the line |
| **Ramp in** | Enters on a slope over 2× the tool diameter at 50% feed, instead of plunging straight down |

**Climb vs conventional**: climb is the normal choice on a router in wood — the chip
starts thick and ends thin, which leaves a cleaner edge and pushes the cutter away from
the work. Conventional suits a machine with backlash it can't take up, or a material that
tears out on the way in.

### Choosing a tool from another folder

The **Tool** dropdown is kept short on purpose. It lists **My Tools**, then **Recent from
other folders** — bits from an imported catalogue that you've picked lately — and the tool
already chosen, wherever it lives. A whole vendor catalogue would bury your own handful of
bits, so it isn't listed there.

To use any other tool, pick **Browse library…** at the bottom of the dropdown:

![The Choose a tool for Profile dialog: folders and tool types down the left, the IDC Woodcraft folder's tools in a table with diameter, flutes, RPM, feed and chip load, and the selected tool's settings on the right](images/04-choose-tool.png)

<!-- FULL APP · 1600 px wide, downscaled from the 2800 px capture. Profile form open, Browse library… chosen from the Tool dropdown. -->

- **Folders** run down the left, each with a count, and it opens on the folder holding the
  current tool.
- **Search** finds a bit by name, size or folder, wherever it is filed.
- The table shows what tells two near-identical bits apart — type, Ø (a taper's is
  marked *tip*), flutes, RPM, feed and chip load.
- **Only tools this operation can cut with can be picked**, so a Profile never takes a drill.
- **Click a row** to see the tool. The foot of the dialog says what chip load it would cut
  at. **Use**, or a double-click on the row, picks it. It then appears under *Recent from other folders* in
  every tool dropdown, so you only browse for it once.
- **Copy to My Tools**, on the right, copies a catalogue bit into your own folder — the way to make a catalogue bit permanently one of yours.

**Esc** or **Cancel** closes the dialog without changing the tool. The dropdown has no
Browse entry until you've imported a folder.

### Depth as a percentage of the stock

Don't know the final board yet? Type the depth with a percent sign, such as `50%`, or click
**%** beside the field. The line under it shows what that comes to. Change the stock's thickness
later and every depth given this way is worked out again, and its toolpath regenerated.

- **100%** goes just through, whatever the board.
- It is a share of the stock **under where the cut starts**. From the stock's top that is the whole
  thickness; on the floor of a 6 mm pocket in a 12 mm board it is the 6 mm that is left, so 100%
  still goes just through and 50% is 3 mm. It follows when the pocket's depth changes, too.
- Type a length with its unit, such as `6 mm`, or click **mm** to go back to a fixed depth.

Inlay and Photo V-Carve depths are lengths only.

### Depth is how far below the start, not a Z position

**Depth is the depth of this cut**, measured down from wherever it starts. It is not the
distance from the top of the stock, unless the cut happens to start there.

Engraving 1 mm into the floor of a 3 mm pocket:

| | |
|---|---|
| Start | *Floor of the pocket* — resolves to Z −3 |
| Depth | `1` — one millimetre of engraving |
| Result | The engraved floor sits at **Z −4**, 4 mm below the top of the stock |

So the number you type is how much material *this* operation removes. To know where the
cut ends up, add it to the start: the form shows the resolved `Z` beside the Start label
for exactly that reason.

Type `4` here instead and you would cut 4 mm below the pocket floor — a 7 mm deep hole
in a 12 mm board.

---

## Adding and removing paths without starting over

Missed one hole in a set of drilled holes? There is no need to delete the operation and do it
again:

**While a form is open, shift-click on the canvas adds a path to the batch or takes one
away.** The path list at the foot of the form shows what's pending — new ones marked as added,
removed ones struck through — and pressing **Regenerate Toolpath** applies it.

Two things protect you here. Nothing follows the selection on its own; only the button
writes. And clicking empty canvas — which clears the selection — does *not* mean "remove
everything", so the commonest misclick in the app costs nothing.

What a shift-clicked path becomes depends on the operation. For profile, trochoidal and
drilling, one path is one operation, so adding a path adds an operation. For pocket and
V-carve, which hold a boundary *and* its islands, the app re-reads the geometry: a path
added **inside** an existing pocket becomes an **island** of it rather than a new pocket.

---

## Pick order is cut order

**Operations run in the order they were created, and nothing re-sorts them.** Click
circle 1, then 2, then 3, generate a drilling operation, and the machine drills them 1,
2, 3. The paths listed at the foot of the form are numbered in that order, so it's visible
before you commit rather than discoverable in the G-code.

Two things deliberately keep their own order: the holes *within* a single path — a ring
of pin holes was picked as a ring, not as eight picks, so the travel optimiser is free to
re-order them — and a rubber-band selection, which has no pick order to record.

---

## Start height

Operations don't have to start at the top of the stock, and the **Start** control is how
you say so. It stores a **reference, not a number**, so it re-resolves every time the
operation regenerates. Deepen the pocket and the lettering in its floor follows it down.

| Option | Means |
|---|---|
| **Auto (from earlier cuts)** | Reads the surface earlier operations left over this operation's footprint, and takes the **highest** remaining material |
| **Stock top** | Pin it to Z 0 |
| **Floor of *&lt;operation&gt;*** | Follow one named operation's floor, whatever depth it ends up at |
| **Custom…** | Type a Z yourself |

**Auto is the right default and it is deliberately conservative.** It takes the highest
remaining material over the footprint, so if any part of the cut hangs over uncut stock
it stays at the top. Reading too high costs an air pass; reading too low is a crash. The
line under the control tells you what it decided and why — *"nothing cut here yet"* means
no earlier cut overlaps this one, *"reaches uncut stock"* means one does but this cut
extends past its edge.

**Custom is the one with no safety net.** The app warns you: *nothing checks this — over
uncut stock the first pass cuts full depth.*

---

## Objects and Program

The right-hand panel has two tabs. They look alike and they are not the same thing.

### Objects — the document

One row per thing you drew or imported. Clicking a row selects it and shows its Properties: a
gear its module and tooth count, a circle its diameter. Each row carries a tag for every kind
of toolpath that cuts it, and the number of its holding tabs; click a tag to open that
toolpath. Deleting the row deletes the thing.

### The program

One row per operation, **in the order the machine runs them**, which is the order they are
written to G-code — with how long each one takes. Hover a row for its share of the whole job.
This is the list to check before exporting. While the tab is open, the bar at the top left of
the canvas has a **View** button, which shows or hides the rapids, the tool's width and the
direction of the cuts.

A whole Generate is **one** folder. Profiling five paths makes five operations but was one
decision, so they sit together as *Profile · 5 objects* and edit as one. The arrow opens the
folder.

![The Program tab: ten operations in two tool blocks — a folder of five pockets on the 1/4" end mill, a tool change, then a folder of five profiles on the 1/8" end mill — each with its run time](images/04-toolpaths.png)

*Ten operations, one tool change, 4 m 20 s in all. Each tool's block is headed by its total,
and the foot of the list splits the time into cutting, rapids and tool changes.*

<!-- FULL APP · 1600 px wide, downscaled from the 2800 px capture. Program tab. -->

| Control | Does |
|---|---|
| Drag a row | Reorder — this changes the program |
| Drag a tool's header | Move that whole tool's block at once |
| Chevron on a tool's header | Fold its block to one line, and unfold it. A folded block still drags and takes drops above or below it |
| Hover → eye | Hide. **A hidden operation is left out of exported G-code** |
| Hover → bin | Delete (on a tool's header, deletes its whole block — click twice) |
| Double-click the name, or hover → pencil | Rename. The G-code and the machine's display use the name |
| Alt-click | Hide or show (a header: the whole block) |
| Right-click | Edit, rename, regenerate, hide, cut earlier or later, delete |
| Click | Select the paths the operation was made from and reopen its form |

Each tool's header carries that tool's total time. The row's ring tells you its
state: **amber** means it needs regenerating, **red** means it failed, a spinner means it's
still working. Hovering says what's wrong.

### Tool changes

Operations sharing a tool are drawn as one coloured block with a **Tool change** line between
blocks.

A **3D profile that roughs with a different bit** uses two tools, so it has two rows:
**Roughing** in the roughing tool's band and **Finishing** in the finishing tool's, each
with its own time. They are one operation — dragging either moves both, and the hide,
rename and delete buttons are on the Finishing row.

The ops list is flat and new operations append to it, so a program can easily read
A, B, A — three tool changes, two of them avoidable. When that happens, a **Group by
tool** button appears, saying how many tool changes it saves. Press it and each tool's operations are gathered together, keeping the
order the tools first appear and the relative order within each tool. It is one explicit,
undoable edit, so the order in your G-code is always one you chose.

> Grouping by tool is not always what you want. Cutting a part free before pocketing it
> is fewer tool changes and a worse idea. Look at the order it proposes before pressing
> it, and remember what the coaster taught: inside features first, outline last.

---

## When something changes underneath

Edit a path, change the stock, or move an operation that another one sits on, and any
operation affected is marked **needs-update** — an amber ring on its row, and the
**Program** tab's count turns amber.

The app doesn't silently regenerate. A toolpath you haven't looked at is worse than an
obviously stale one, and regenerating can take real time on a complex pocket. Open the
operation and press **Regenerate Toolpath** when you're ready, or regenerate everything at once
with the arrows beside **+** on the Program tab.

**The export review counts stale operations as a warning**, so a job can't quietly go to
the machine with a toolpath that no longer matches its geometry.

### When a Generate fails

The reason appears in the form, directly above the button, where it can be fixed.

- **An operation that click created is removed again.** A row claiming a cut that
  doesn't exist is worse than no row at all.
- **An operation that already existed keeps its slot and its error.** Deleting your work
  because a re-Generate failed would be the worse of the two mistakes — fix the setting
  and press the button again.

The commonest causes are an open path where a closed one is needed, geometry too small
for the selected tool, and a depth the tool can't reach. [Chapter 11](11-troubleshooting.md)
goes through them.

---

## Next

- **[5. Profiles and pockets](05-pockets.md)** — cut side, tabs, and the five pocket strategies
- **[10. Simulating and exporting](10-export.md)** — the preflight review and post-processors
