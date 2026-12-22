# The screen

![The app on opening](../../docs/images/01-empty.png)

| Area | Where | Holds |
|---|---|---|
| **Top bar** | Top | File and Workshop menus, the project name, the three steps, Undo, Redo, **Search** (Ctrl+K), mm/in, feed units, **MCP** (AI assistant), theme, **?** help mode, **Export G-code** |
| **Tool list** | Far left | **Measure** and **Constrain**, then every tool in groups: Draw, Modify, Toolpaths, Hold-down, Job. Folds to its icons |
| **Start panel** | In place of the tool list | What you started in the tool list: a drawing tool's settings (the next shape, the next text), the form of a toolpath, Modify tool, Hold-down or Job you picked there, or the clock designer for a new clock. Close it with **×** and the tools are back |
| **Canvas** | Middle | Your drawing and toolpaths; a right click opens a menu for the part under the pointer or for the canvas (rows in Objects and Program have one too); with the **Program** open, a **View** button in the bar top left (which operations, rapids, tool width, direction) and the cut order as a slim strip along the bottom |
| **Right panel** | Right | The **Stock** and **Job** cards, the selection's **Properties** when you select something already there (with the toolpaths that cut it; × or Esc drops the selection), **Objects** and the **Program** (each folding by its header). A toolpath opened from the Program or an object, Constrain, the clock, Stock or Job opens in its place, with the way back in its header |
| **Status bar** | Very bottom | Mode, cursor position, grid, machine |

## Top bar

| Control | Does |
|---|---|
| File | New project, Open, Save as ([save and reopen a project](../how-to/save-a-project.md)), Import file ([a drawing or model](../how-to/import-a-file.md)), and Export SVG or DXF: the selected paths, or all of them, for another program |
| Workshop | Your own shop, kept in this browser rather than in a project: the tool library, materials, spindles, the machine profile and the post-processor |
| Project name | Click to rename the project. The note beside it says whether your work is kept in this browser |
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
| **Design** | The drawing and its toolpaths, where you draw, generate and [order the program](../how-to/change-the-cut-order.md): the **Program** on the right, with order checks and the time split into cutting, rapids and tool changes |
| **Simulate** | [The job played back](../how-to/simulate-a-job.md), in **2D** or **3D**, with the G-code alongside |
| **Machine** | [Driving a FluidNC machine](machine-tab.md) |

## Tool list

[Measure](../how-to/measure-a-distance.md) (M) and [Constrain](../how-to/use-constraints.md) (C) at the top, always there; then every tool, under each other in groups, an icon
and its name on each row. One group is open at a time: click a group's name to open it, and
the open one folds. The button beside **Tools**, above it, folds the whole list to its icons, with the
name on hover; the app remembers both. **Import** is in the **File** menu.

Each icon has the colour of what it leaves on the canvas: blue for the drawing, shape, part
and Modify (they make paths), the operation's own colour for a toolpath, amber for tabs
and strips. Measure leaves nothing and is grey.

With no tool on, a click selects. To put a tool down, press **Esc**, click it again, or use
the **×** above its settings.

| Group | Tools |
|---|---|
| **Draw** | [Pen](../how-to/draw-with-the-pen.md), its curve type in its settings · [Text](../how-to/add-text.md) · the shape or part you picked last; the arrow beside it (or **S**) opens the picker with them all |
| *Shape picker* | **Shapes:** Rectangle · Rounded rectangle · Sign · Circle · Ellipse · Polygon · Star · Heart · Slot · Shield · Spirograph · Maze. **Parts:** Board · Gear · Cam · Ratchet · Escapement · Pendulum · Track · Box · Finger joint · Dovetail · Bowtie · Clock |
| **Modify** | Boolean · Weld · Offset · Pattern · Nest · Corners · Along Path · Trace · Duplicate |
| **Toolpaths** | Profile · Pocket · Drill · V-Carve · Surface · Inlay · Trochoidal · Photo V-Carve · 3D Profile · Fluting |
| **Hold-down** | Tabs · Holding Strips |
| **Job** | [Double-Sided](../how-to/cut-both-sides.md) · [Tiling](../how-to/cut-a-long-board-in-tiles.md) |

With something selected, a bar under it offers the same **Add toolpath** and **Modify**,
and **Duplicate**.

## Canvas bar

Across the top of the canvas: the **sheet** you are on, **Snap** ([snap to the grid and to
other parts](../how-to/snap-to-grid.md), G), the grid size, and the **lock**
([stop parts moving by accident](../how-to/lock-dragging.md), L). On the right, zoom out,
the zoom level, zoom in, fit the stock, and **1:1** (real size, once the screen is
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
| **Stock** card | Size, origin and material. Click it to open the Stock panel |
| **Job** line | Safe height, Auto Feeds and hold-down. Limits, spindle, motion and the settings file are in the machine profile (**Workshop → Machine profile**) |
| **Objects** | The document: [one row per thing](#objects) |
| **Program** | The toolpaths: [one row per operation, in cut order](#program) |

### Objects

One row per thing in the project: every path, group and imported model, with a badge for
each toolpath that cuts it and its tab count. An import or a group is a folder.

- **Click** a row to select what it stands for and see its Properties. Clicking a folder
  selects everything in it; **Shift-click** adds to the selection.
- **Click the arrow** on a folder to open or close it.
- **Hover** a row for rename, hide and delete.

### Program

One row per toolpath, in the order the machine runs them, which is the order they are
written to G-code. Toolpaths on the same tool sit under one header with the tool's name and
total time, and a **Tool change** line separates the runs.

- **Click** a row to reopen its form.
- **Drag** a row to change the cut order.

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

Messages appear here too. Click one to dismiss it.

## Status ring on rows

| Ring | Means |
|---|---|
| Amber | Needs regenerating |
| Red | Failed |
| Spinner | Working |
