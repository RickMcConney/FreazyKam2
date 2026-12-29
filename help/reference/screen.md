# The screen

![The app on opening](../../docs/images/01-empty.png)

| Area | Where | Holds |
|---|---|---|
| **Top bar** | Top | File and Workshop menus, the project name, the three steps, Undo, Redo, **Search** (Ctrl+K), mm/in, feed units, **MCP** (AI assistant), theme, **?** help mode, **Export G-code** |
| **Tool list** | Far left | The stock, the **Draw** / **CAM** switch, then **Select all on sheet**, **Measure** and **Constrain**, and the tools in groups: Draw and Modify, or Toolpaths, Hold-down and Job. Folds to its icons |
| **Start panel** | In place of the tool list | What you started in the tool list: a drawing tool's settings (the next shape, the next text), the form of a toolpath, Modify tool, Hold-down or Job you picked there, or the clock designer for a new clock. Close it with **×** and the tools are back |
| **Canvas** | Middle | Your drawing and toolpaths; a right click opens a menu for the part under the pointer or for the canvas (rows in Objects and Program have one too); with the **Program** tab open, a **View** button in the bar top left (rapids, tool width, direction) |
| **Right panel** | Right | The **Objects** and **Program** tabs, and under them the selection's **Properties** (with the toolpaths that cut it; × or Esc drops the selection) and the preflight line. It folds to a strip of icons. A toolpath opened from the Program or an object opens in the lists' place, with the program as a strip of icons beside it; close it with **×** |
| **Status bar** | Very bottom | Mode, cursor position, grid, stock, machine |

## Top bar

| Control | Does |
|---|---|
| File | New project, Open, Save as ([save and reopen a project](../how-to/save-a-project.md)), Import file ([a drawing or model](../how-to/import-a-file.md)), Export SVG or DXF (the selected paths, or all of them, for another program), and [Project settings](#project-settings) |
| Workshop | Your own shop, kept in this browser rather than in a project: the tool library, materials, spindles, machines and the post-processor. **Export all settings** and **Import settings** [back them up or move them](../how-to/move-your-settings.md) |
| Project name | Click to rename the project. The dot beside it is amber when there are changes you have not saved to a file; they are kept in this browser |
| Design · Simulate · Machine | The [three steps](#the-three-steps) |
| Undo, Redo | Step back and forward through your edits |
| mm / in, /min / /s | [Switch between mm and inches](../how-to/switch-units.md), and how feeds are shown |
| Plug | [Connect an AI assistant](../how-to/connect-an-ai-assistant.md); the dot shows whether it is connected |
| Sun / moon | [Light or dark theme](#light-or-dark-theme) |
| ? | Help mode: click any button or panel to open its help page (?) |
| Export G-code | [Export G-code](../how-to/export-g-code.md) |

## The three steps

| Step | Shows |
|---|---|
| **Design** | The drawing and its toolpaths, where you draw, generate and [order the program](../how-to/change-the-cut-order.md): the **Program** on the right, with the time split into cutting, rapids and tool changes |
| **Simulate** | [The job played back](../how-to/simulate-a-job.md), in **2D** or **3D**, with the G-code alongside. The button in the outer corner of either side folds it to a strip, to give the picture more room |
| **Machine** | [Driving a FluidNC machine](machine-tab.md) |

## Tool list

At its head, the button at the left folds the list to its icons, with the names on hover, and
the switch beside it shows the tools as tiles or as a list. The app remembers both. Under that
is the **stock**, its material and size: click it for the [project settings](#project-settings).

The **Draw** / **CAM** switch shows the drawing groups or the cutting ones. **CAM** also turns
[Lock dragging](../how-to/lock-dragging.md) on, so parts stay put; **Draw** puts it back as it was.
Under the switch, always there: **Select all on sheet** (**Deselect** once something is
selected), [Measure](../how-to/measure-a-distance.md) (M) and
[Constrain](../how-to/use-constraints.md) (C). **Import** is in the **File** menu.

Each icon has the colour of what it leaves on the canvas: blue for the drawing, shape, part
and Modify (they make paths), the operation's own colour for a toolpath, amber for tabs
and strips. Measure leaves nothing and is grey.

With no tool on, a click selects. To put a tool down, press **Esc**, click it again, or use
the **×** above its settings.

| Group | Tools |
|---|---|
| **Draw** | [Pen](../how-to/draw-with-the-pen.md), its curve type in its settings · [Text](../how-to/add-text.md) · the shape or part you picked last; the arrow beside it (or **S**) opens the picker with them all |
| *Shape picker* | **Shapes:** Rectangle · Rounded rectangle · Sign · Circle · Ellipse · Polygon · Star · Heart · Slot · Shield · Spirograph · Maze. **Parts:** Board · Gear · Cam · Ratchet · Escapement · Pendulum · Track · Box · Finger joint · Dovetail · Bowtie · Clock |
| **Modify** | Boolean · Weld · [Revolve](../how-to/revolve-a-line.md) (rotary stock) · Offset · Pattern · Nest · Corners · Along Path · Trace · Duplicate |
| **Toolpaths** | Profile · Pocket · Drill · V-Carve · Surface · Inlay · Trochoidal · Photo V-Carve · 3D Profile · Fluting. With rotary stock, [Rotary Carve](../how-to/carve-on-a-rotary.md) alone |
| **Hold-down** | Tabs · Holding Strips |
| **Job** | [Nest](../how-to/nest-parts.md) · [Double-Sided](../how-to/cut-both-sides.md) · [Tiling](../how-to/cut-a-long-board-in-tiles.md) |

With something selected, a bar at the bottom of the canvas offers the same **Add toolpath** and **Modify**,
and **Duplicate**.

## Canvas bar

Across the top of the canvas: the **sheet** you are on, **Snap** ([snap to the grid and to
other parts](../how-to/snap-to-grid.md), G), the grid size (click it to [lock it](../how-to/snap-to-grid.md#lock-the-grid-size)), and the **lock**
([stop parts moving by accident](../how-to/lock-dragging.md), L). At the bottom right, zoom in,
the zoom level, zoom out, fit the stock, and **1:1** (real size, once the screen is
calibrated).

## Light or dark theme

The **sun / moon** button in the top bar switches the whole app between a dark theme and a
light one. In the dark theme it shows a sun (click for light); in the light theme, a moon
(click for dark).

The app starts dark. Your choice is saved in this browser, so it stays after a reload; it
is not part of a project file. It changes only how the screen looks, never the drawing or
the G-code.

Light can be easier to read in a bright workshop or on a screen in sunlight; dark is kinder
to the eyes in a dim room.

## Right panel

| Part | Holds |
|---|---|
| **Objects** tab | The document: [one row per thing](#objects) |
| **Program** tab | The toolpaths: [one row per operation, in cut order](#program) |
| **Properties** | What you have selected: its size, position, angle and settings, what cuts it and what holds it |
| Preflight line | A dot and the number of warnings. Click it to open the export check. Beside it, the post-processor |

The button at the top right folds the panel to a strip of icons, one per operation.

### Objects

One row per thing in the project, oldest first: every path, group and imported model, with a
tag for each kind of toolpath that cuts it and its tab count. An import, a group, or what one
Pattern, Duplicate or clock made is a folder. The **+** adds a shape, a part, text, a pen
path or a file.

- **Click** a row to select what it stands for and see its Properties. Clicking a folder
  selects everything in it. **Shift-click** selects the rows between; **Ctrl/⌘-click** adds a
  row or takes it away.
- **Double-click** a name to rename it.
- **Click a tag** to open that toolpath, or the tab count to change the tabs.
- **Click the arrow** on a folder to open or close it.
- **Hover** a row for rename, hide and delete; **right-click** it for the rest.

### Program

One row per toolpath, in the order the machine runs them, which is the order they are
written to G-code. What one Generate made for several objects is a folder. Toolpaths on the same tool sit under one header with the tool's name and
total time, and a **Tool change** line separates the runs.

- **Click** a row to reopen its form.
- **Drag** a row to change the cut order.
- **Hover** a row for rename, hide and delete; **right-click** it for the rest.
- The **+** adds an operation; the arrows beside it regenerate every toolpath.

## Project settings

Open them from the stock at the top of the tool list, the stock in the status bar, or **File →
Project settings…**. They are saved with the project.

| Card | Holds |
|---|---|
| **Stock** | [Width, height and thickness](../how-to/set-up-your-stock.md) |
| **Origin** | [Where X0 Y0 and Z0 are](../how-to/set-your-work-origin.md) |
| **Material** | What the stock is made of. **Manage materials…** opens the library |
| **Job** | [Safe height, Auto Feeds, what holds the parts, double-sided and tiling](../how-to/set-up-the-job.md) |

Limits, spindle and motion are in the machine profile (**Workshop → Machines**), which
stays in this browser.

## Status bar

| Shows | Means |
|---|---|
| **Mode** | The tool in use, and what a click or drag does |
| **X, Y** | Where the mouse is, measured from the work origin |
| **Grid** | The size of one grid square at this zoom |
| **Calibrate** | Set up this screen so **1:1** shows parts at real size |
| **Stock** | The material and size. Click to open the project settings |
| **Rigidity** | How stiff your machine is set to be. Click to open the machine profile and change it |
| Machine | The machine's name if you gave it one, the post-processor, and whether a machine is connected |
| **What's new** | The version's date. Click for [what changed](../whats-new.md) |

Messages appear here too. Click one to dismiss it.

## Status ring on rows

| Ring | Means |
|---|---|
| Amber | Needs regenerating |
| Red | Failed |
| Spinner | Working |
