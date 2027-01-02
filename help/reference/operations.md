# Operations and their settings

Field names are as they appear in each form.

A new operation's form opens on the left, in place of the tool list; one you open from the
**Program** or an object's tag opens on the right. Every form has the same layout: what to cut,
then the depth, then a box for each tool. A toolpath you open shows its estimated cut time at the top right.

A closed box sums the tool's settings up, with any you have changed in blue. Click it, or its title
line, to edit them; buttons at the top then show each changed setting's default and reset it. The
line at the foot of the box says what feed and speed the tool runs at. Click it to
[change them for this toolpath](../how-to/tune-feeds-and-speeds.md#run-one-toolpath-faster-or-slower). Where a form has two tools, opening one box closes the other.

## Common fields

| Field | Meaning |
|---|---|
| **Tool** | Only tool types that suit the operation are listed. **Browse library…** finds others |
| **Start** | Where in Z the cut begins: **Auto (from earlier cuts)**, **Stock top**, **Floor of** *operation*, **Custom…** |
| **Depth** | How far below the **start** to cut. Type a length, or a percentage such as `50%` (or click **%**) of the stock under the **start**: 100% goes just through, from the top or from a pocket's floor, and it follows when you change the thickness |
| **Step Down** | Depth per pass. Auto-set from tool, material and rigidity when Auto Feeds is on |
| **Feed**, **Plunge** and **Spindle** | Once the toolpath exists, click the feed and speed at the foot of the tool's box: run this toolpath slower or faster than its tool normally would. Type a value, or drag a slider in %. **Feed** changes the plunge too, until you type a plunge of its own; the arrow beside its slider puts it back. The machine's limits still hold. Applies at once, without Regenerate. With two tools, each has its own |
| **Direction** | **climb** or **conventional** |
| **Stock Allowance** | Material left on the wall. Negative cuts past the line |
| **Ramp In** | Enters on a slope (2× tool diameter, 50 % feed) instead of plunging |

The button under the settings reads **Toolpath Up to Date** and is off when nothing has
changed since the toolpath was generated.

## Which operation

| Operation | Does | Needs | Tools offered | Has Start |
|---|---|---|---|---|
| [Profile](#profile) | Cuts along a line | Any path (open = centerline only) | End mill, bull nose, ball nose, V-bit, taper | ✓ |
| [Trochoidal](#trochoidal) | Cuts a slot in loops | Any path (open = centerline only) | End mill, bull nose, ball nose | — |
| [Pocket](#pocket) | Clears an area | Closed path | End mill, bull nose, ball nose | ✓ |
| [Drill](#drill) | Makes holes | Circles or clicked points | Peck: any tool · Helical: end mill | ✓ |
| [Surface](#surface) | Flattens the stock | Nothing selected | End mill | — |
| [V-Carve](#v-carve) | Carves with depth from width | Closed path | V-bit, taper | ✓ |
| [Photo V-Carve](#photo-v-carve) | Carves a photo as grooves | An image | V-bit | ✓ |
| [Inlay](#inlay) | Cuts socket and plug | Closed path | Roughing: end mill · Finishing: V-bit, taper, end mill | — |
| [Fluting](#fluting) | Carves along a line, depth from a profile you draw | Any path (usually open) | V-bit, taper, ball nose | — |
| [3D Profile](#3d-profile) | Carves a 3D surface | An STL or image | Finishing: ball nose, bull nose, taper · Roughing: ball nose, bull nose, end mill | — |
| [Rotary Carve](#rotary-carve) | Carves models all round on a bar | The models on a [rotary bar](../how-to/carve-on-a-rotary.md) | Finishing: ball nose, bull nose, taper, end mill · Roughing: ball nose, bull nose, end mill | — |
| [Double-Sided](#double-sided) | Sets up a job cut on both faces | The stock as the only sheet | End mill (for the dowel holes) | — |
| [Tiling](#tiling) | Splits a board longer than the machine into tiles | The stock as the only sheet | End mill (for the pin holes) | — |

---

## Profile

| Field | Options / meaning |
|---|---|
| Cut Side | **inside** (hole edge) · **outside** (part edge) · **centerline** (on the line) |
| Optimize Path | One routed cut for a whole sheet of parts. Shown when several parts can share it |
| Bridge Gaps Through Waste | Under Optimize Path. May cut straight across waste between parts, up to a set length, to join toolpaths |
| Start, Depth | See common fields |
| Tool | End mill, bull nose, ball nose, V-bit, taper |
| Step Down, Direction | See common fields. On a **centerline** cut of open lines, Direction is **Mixed** (default: each depth the other way from the last, no lift between) or **One way** (every depth from the start of the line, with a lift and a move back, which takes longer). With closed shapes selected too, that choice is called **Open Lines** |
| Stock Allowance | −5 to +5 mm. Hidden for centerline |
| Round Inside Corners | Rounds the path in inside corners so the machine keeps its feed. Hidden for centerline |
| Corner Relief | **None** · **Dogbone** · **Minimal** (stops short by a % of the bit) · **T-Bone**. A notch at each corner the bit cannot reach, sized for the bit. Hidden for centerline and Optimize Path. See [Cut dogbone corners](../how-to/cut-dogbone-corners.md) |
| Finishing Pass | The depth passes stay this far off the wall, then one lap at full depth cuts it clean. The lap goes down in the cut already made, blends onto the wall and runs a little past its start before it blends off. Where there is no room for that it starts on the wall itself. Hidden for centerline |
| Spring Pass | Under Finishing Pass. Goes round the wall twice |
| Ramp In | 2× dia, 50 % feed |

## Trochoidal

| Field | Meaning |
|---|---|
| Cut Side | inside · outside · centerline |
| Depth | See common fields |
| Tool | End mill, bull nose, ball nose |
| Step Down | See common fields |
| Amplitude | How far the loops swing each side |
| Step / Loop | How far each loop moves forward |
| Direction | climb · conventional |
| Finishing Pass | Clean sweep after the loops (the two walls, on centerline) |
| Ramp In | Spiral down over 2× dia, 50 % feed |

Slot width (centerline) = 2 × Amplitude + tool diameter.

## Pocket

| Field | Options / meaning |
|---|---|
| Invert Pocket | Shown for nested shapes. Swaps which area is cleared |
| Start, Depth | See common fields |
| Clearing | End mill, bull nose, ball nose |
| Step Down | See common fields |
| Strategy | **auto** · raster · contour · morph · adaptive |
| Stepover | % of tool diameter. Called **Engagement** on adaptive |
| Angle | Raster direction. On auto: tick **Auto (longest passes per area)** to let it choose |
| Direction | climb · conventional, for the walls and every ring |
| Rows | The straight rows of raster, and of auto where it rasters. **Mixed** (default) zigzags, half of it the other way. **Climb** or **Conventional** cuts every row the same way: the bit goes back over each row to start the next, which takes longer. A finishing tool that rasters the floor has a **Rows** of its own |
| Stock Allowance | Left on walls; negative grows the pocket |
| Corner Relief | **None** · **Dogbone** · **Minimal** · **T-Bone**, as Profile. Sized for the finishing tool when there is one |
| Ramp In | 2× dia, 50 % feed |

**Finishing** (end mill, bull nose, ball nose, **Same tool**, or **None**)

| Field | Meaning |
|---|---|
| Step Down, Stepover | The finishing tool's own |
| Leave on Walls | Stock the clearing tool leaves for it. Default 0.3 mm |
| Spring Pass | Goes round the walls twice |
| Finish Floor | Goes over the whole floor too, after **Leave on Floor** (default 0.2 mm), with its own **Floor Strategy** and, for straight rows, its own **Rows** |

With **Auto Feeds** on, raster, contour, morph and auto run slower where the bit cuts much wider
than the stepover: the first line at each depth, or a slot as wide as the bit. The feed goes down by
20 % at most, less where the chip would get too thin for the material, and more if you raised the
feed of that toolpath yourself. Adaptive and the finishing tool keep one feed.

A rest-clearing pass always runs before the wall pass. **Alt**-click Generate to force a
strategy that declined the shape.

## Drill

| Field | Meaning |
|---|---|
| Mode | **Peck at Points** · **Helical (Circle)** |
| Drill Points | Peck: centres of the selected circles, or click the canvas to place points |
| Source Circles | Helical: the selected circular paths, each bored at its own diameter |
| Start, Depth | See common fields |
| Tool | Peck: any tool (a drill is best) · Helical: end mill only |
| Step Down | See common fields |

Between pecks the drill lifts to the surface, goes back down at rapid and feeds from 1 mm
above the last depth.

Pick order = drill order. Peck with an end mill, ball nose or taper shows a warning.

## Surface

| Field | Meaning |
|---|---|
| Depth | See common fields |
| Tool | End mill only |
| Step Down | See common fields |
| Stepover | 10–90 % |
| Angle | 0–180° |

Covers the whole stock. No selection needed.

## V-Carve

| Field | Meaning |
|---|---|
| Start | See common fields |
| Max Depth | Deepest allowed. A limit, not a target |
| Clearing | End mill that clears wide areas flat, **Same V-bit**, or **None — centre line only** |
| Finishing (or Carving) | V-bit, taper. Its settings give the widest cut |

## Photo V-Carve

| Field | Meaning |
|---|---|
| Image | An imported PNG, JPEG or WebP |
| Start | See common fields |
| Depth at White | Depth for the lightest areas |
| Depth at Black | Depth for the darkest areas |
| Tool | V-bit only |
| Angle | Groove direction, 0–180° |
| Spacing, Lines | Read-only. Equals the deepest groove's width; shows the line count |

## Inlay

| Field | Meaning |
|---|---|
| Half | **Female (Socket)** or **Male (Plug)** |
| Invert | Shown for nested designs. Which part is the plug |
| Mirror | Male only. Flips the plug for text or non-symmetrical designs |
| Cut-out Outline | Male only. Draws a path round the plug and profiles it free |
| Inlay Depth | Socket depth |
| Glue Gap | Space left under the plug. Warns when the V-bit's ridges are taller |
| Clearance | Slack around the plug, −1 to +1 mm |

**Clearing** (the end mill that clears the bulk)

| Field | Meaning |
|---|---|
| Step Down | Depth per pass |
| Clearing Strategy | **Auto** · **Raster** · **Contour** |
| Stepover | 10–90 % |
| Ramp In | 2× dia, 50 % feed |

**Finishing** (V-bit or taper for sloped, end mill for flat, or **None — clearing tool only**. Same on both halves)

| Field | Meaning |
|---|---|
| V-bit Stepover | Female only. Spacing of the V-bit's passes in corners the end mill can't reach, and the height of the ridges they leave |

The button reads **Generate Female Toolpath** or **Generate Male Toolpath**.

## Fluting

| Field | Meaning |
|---|---|
| Tool | V-bit or taper (V-groove), ball nose (round-bottomed flute) |
| Depth | The deepest point of the flute, below the start. The profile is fractions of it |
| Start | Where the flute starts from. **Auto** starts on a pocket's floor when the whole flute lies on it, with room for the bit |
| Step Down | Depth per pass. No pass goes more than one step deeper anywhere |
| Height Profile | Depth along the path: left = path start, right = path end, top = surface, bottom = full depth. Drag the points |
| Points | Number of breakpoints. Changing it re-spaces them and keeps the shape |
| Point N at · Depth | The selected point's position (%) and depth, typed exactly |
| Smooth | A curve through the points that never overshoots them. Off: straight lines |
| Reverse | The profile starts at the path's end |

The line under Depth gives the groove's width at full depth. Dragged points snap to the
surface, full depth and the neighbouring points' depths. The same profile is stretched
over every selected path.

## 3D Profile

| Field | Meaning |
|---|---|
| Model | Listed under *STL* or *Depth map image* |
| Relief Depth | Depth map only. Height from background to white |
| Dark is high | Depth map only. Black becomes the top |
| Boundary | **Model box** · **Stock** · any closed path |
| Model Top Below Stock | Lowers the whole model |
| Max Depth | Deepest below stock top |
| Skip finished top | Leaves a face within the tolerance of the stock top uncut |
| Ramp In | Both passes enter on a slope, 50 % feed |

**Roughing** (ball nose, bull nose, end mill, or **None — single pass**)

| Field | Meaning |
|---|---|
| Stepover | 5–100 % |
| Step Down | Depth per level |
| Angle | Blank = auto (finishing angle + 90°) |
| Stock Allowance | Left for finishing, 0–2 mm. Default 0.3 mm |

**Finishing** (ball nose, bull nose, taper; called **Carving** when there's no roughing tool)

| Field | Meaning |
|---|---|
| Stepover (XY) | % of diameter (of the **tip** on a taper) |
| Strategy | **Raster** · **Waterline** (depth maps: Raster only) |
| Angle | Raster only. −90° to +90° |

## Rotary Carve

Only with [rotary stock](../how-to/carve-on-a-rotary.md). Carves every visible model on the bar.

| Field | Meaning |
|---|---|
| Passes | **Around**: a spiral, the bar turning steadily · **Along**: the length of the piece, with the grain |
| Direction, for each bit | **Around** only. **Conventional** (default) · **Climb**: the bar turns the other way. **Along** cuts both ways |
| Stem Diameter | The stem left at each end of every piece, to hold it |

**Finishing** (ball nose, bull nose, taper, end mill)

| Field | Meaning |
|---|---|
| Stepover | % of diameter (of the **tip** on a taper) |

**Roughing** (ball nose, bull nose, end mill, or **None — already roughed**)

| Field | Meaning |
|---|---|
| Stepover | % of diameter |
| Step Down | Depth per layer. It goes from the tail to the chuck and back, a layer each way, the bar turning back with it. The stem at the base is cut last |
| Stock Allowance | Left on the outside for finishing, 0–2 mm. Default 0.4 mm. None on flat bases and square shoulders: this bit cuts those to size |

---

## Double-Sided

| Field | Notes |
|---|---|
| Pick the Flip to Start / Flip | **Left ↔ Right** (side B to the right) · **Top ↔ Bottom** (side B below). Changing it later carries side B with it |
| Pin 1 Ø (small) · Pin 2 Ø (big) | Must differ by 1 mm or more. Default 8 and 10 mm |
| Pin 1 from bottom/left · Pin 2 from top/right | Along the flip axis, each from its own end |
| Into Spoilboard | How far the dowel holes go past the stock |
| Tool | The end mill that bores the holes. Default: the largest that fits the small hole |
| Show Side A / B · Send N Paths to Other Side | Pick the side to simulate and run · mirror the selection onto the other side |

No Generate button: the dowel holes are drilled automatically, first. **Make Single-Sided** ends the job.

## Tiling

| Field | Notes |
|---|---|
| Pick the Slide Axis to Start / Slide the Board | **Along X** · **Along Y** |
| Machine Travel | Usable travel along the slide axis. Starts at Machine Limits' Table Width/Height |
| Tiles | **−** · **+** · **Even**, and each seam's position. Seams can also be dragged on the canvas |
| Pin 1 Ø (small) · Pin 2 Ø (big) | Must differ by 1 mm or more. Default 8 and 10 mm |
| Pin 1 from left/bottom · Pin 2 from right/top | Across the board |
| From Tile Start | How far into each tile the pins are |
| Into Spoilboard | How far the FIRST pair of pin holes goes past the board, for the pins. Every later pair goes only through the board |
| Tool | The end mill that bores the holes. Default: the largest that fits the small hole |

No Generate button: the pin holes are drilled automatically, first in every tile. **Make Single Board** ends the job.

---

## Modify and Hold-down

| Tool | Fields | Button |
|---|---|---|
| **Boolean** | Operation: union · intersect · subtract | Apply Boolean |
| **Offset** | Distance (+ outset, − inset) · Keep shape · Keep generated shapes · Corner Style: miter · round · square | Apply Offset |
| **Pattern** | Mode: linear (Rows, Cols, X Gap, Y Gap) · circular (Count, Radius, Start°, End°, Rotate items) | Apply Pattern |
| **Tabs** and **Holding Strips** (one form) | Several paths: Hold With: Joined by strips · Tabs on each path. Tabs: Count · Height · Length. Strips: Joins Per Part · Height · Width | Apply Tabs (Apply Tabs to N Paths) · Place Strips / Re-place Strips · Remove N Tabs or Strips |
| **Corners** | Corner Treatment: Outer Round · Inner Round · Chamfer · Dogbone · None · Radius (**Tool Radius** for Dogbone) | Apply to All Corners / Apply to N Selected Corners |
| **Duplicate** | No fields: copies of the selection follow the mouse, each click places one, Esc finishes (Ctrl+D) | Start Duplicating / Stop Duplicating |
| **Nest** | Gap: Set · Cutter (+ end mill) · Toolpaths · Part Gap · Edge Margin · Rotation Step: None · 90° · 45° · 15° · Pack From: a corner, an edge or the middle of the stock · Horizontal · Vertical · Fill stock with copies (+ Parts, Copy toolpaths) · Nest inside holes · Avoid other paths | Nest on Stock (Fill Stock when filling; Update Nest from the Nest row on the Objects tab) |
