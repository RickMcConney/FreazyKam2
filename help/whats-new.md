# What's new

Newest first. The date at the bottom right of the app is the version you have.

## January 2, 2027

- **Profile** with a **Finishing Pass**: the last pass goes down in the cut the depth passes made, blends onto the wall and runs a little past its own start before it blends off. It went down and up on the finished wall, which can leave a mark. Where there is no room for it, in a very small hole or between tabs, it cuts as before. Generate again to get it.

## December 31, 2026

- Number fields take a comma as the decimal point: `3,5` is 3.5. It was read as 3. A length with a thousands separator, such as `1,234.5`, is refused and the field keeps its value.
- **Profile** on the **centerline** of an open line: **Direction** is now **Mixed** or **One way**. It was climb or conventional, which did nothing there. **Mixed** cuts there and back, as before. **One way** cuts every depth from the start of the line.
- **Pocket** runs slower where the bit cuts at its full width, such as the first line at each depth. The lines after it take only the stepover and keep their feed. It works by itself on every strategy but adaptive, with **Auto Feeds** on. Generate again to get it.

## December 30, 2026

- **Run your machine from an iPad.** Open `http://fluidnc.local/flash/freazyKam.html#app` in Safari and FreazyKam runs inside the controller's own page, with no second window. It needs the new relay file on the controller: see [Run your machine from an iPad](how-to/use-an-ipad.md). On a computer the old file still works.
- **Drill**, peck: between pecks the drill goes back down the hole at rapid and feeds from 1 mm above the last depth. It fed all the way down from the surface each time, so deep holes are much quicker. Generate again to get it.
- **Drill**, peck, and **Profile** without **Ramp In**: the first plunge starts to feed 2 mm above the stock. It fed from safe height.
- Type `/2` or `*2` in a number field to halve or double the value that is there. Any number works, such as `/3`.

## December 29, 2026

- **Rotary Carve** roughs from the tail to the chuck and back, a layer each way, with no lift between layers. The bar turns back with it, so roughing no longer winds A up; the finish still turns one way. The piece nearest the tail is roughed first and the stem at its base last, in one spiral straight down and a second that takes the allowance off a flat base, so solid wood holds the cut. Generate again to get it.
- A round rotary bar is set by its **Diameter** in the project settings, which you can measure. It was its radius.
- Machine step: each G-code file you open has its own **Send to card**, above the design. Send a job split by tool one file at a time, without clearing the project.
- Machine step: a loaded rotary job shows the outline of its part on the **Bed**, so you can see it is the right one. It was a line down the middle of the bar.
- Rotary G-code names the bar it is for in a comment at the top. The Machine step warns when a loaded job is for another bar than the open project's, as **Probe Z** would then set the wrong height.
- On a tablet or in a narrow window, one side panel is open at a time and the other folds to a strip, so the drawing keeps its room. The tools start as a list there; **Tiles** is one click away, and is remembered apart from your choice on a wide window.
- In a narrow window, units, the assistant, the theme and help are in the **…** menu at the top right, and **Export** always fits.
- **Machine** step on a tablet held upright: position, bed, overrides and jog are one column, with **STOP** always in view.
- On a touch screen, buttons, rows and fields are bigger. What a mouse finds by hovering is always there, or under **⋯** on the row.
- In **Program**, drag an operation by its grip with a finger. Anywhere else on the list, a finger scrolls.
- The screen stays on while a job runs, where the browser allows it. It needs FreazyKam opened over https, and on an iPad iPadOS 16.4 or later.
- On an iPad or an Android tablet, files are saved as `.fkam`, `.fkset` and `.gcode`, not as `.fkam.json`, and **Open** and **Import** take them. Files saved as `.fkam.json` open too.
- On a touch screen, **⋯** → **Select several** on a row in **Objects** lets you tap more rows to add or remove them.
- **Tool library:** a folder has a pencil to rename it. On a touch screen, open the folder and use its **⋯**.
- FreazyKam asks the browser to keep your machines, tools and unsaved work when the device runs low on space. The browser may say no, so do keep a copy with **Export all settings…**.
- FreazyKam on an iPad's home screen cannot run a machine, and **Connect** says so there. iPadOS puts the relay window over the whole app. Drawing, saving and exporting work as usual, and the installed app on a PC or Mac still connects.
- On a phone, FreazyKam says it does not fit, and the **Machine** step is off: that screen is too small to run a machine from.
- Works in Safari from version 15.4, so on iPads that stop at iPadOS 15 too. It needed 16.4. A browser that is too old now says so, instead of asking you to reload.
- **Nest** can start in any corner of the stock, or stand centred on an edge or in the middle. **Pack From** is now a picture of the board: click a corner, an edge or the middle, then pick **Horizontal** or **Vertical**. It shows how the board fills and where the offcut stays.
- An outside **Profile** rolls the cutter round a sharp point of the part instead of swinging out past it. The point stays as sharp, and the cut no longer runs into the part next to it on a tight nest. **Optimize Path** does this where another part is in the way. Generate existing toolpaths again to get it.
- The panels no longer jump sideways when a scrollbar appears or goes.
- Machine step: at a tool change the **Job** card says **Waiting for you** and names the bit to fit.
- Machine step: in **Alarm**, the card says what happened and what to do. After a limit switch, a move past the machine's travel or an emergency stop the button is **Reset**, as FluidNC ignores **Unlock** there.
- Machine step: click the X, Y or Z position to type one. **Set** makes the spot where the tool stands that number, **Go** moves the axis there. See [Type a position](reference/machine-tab.md#type-a-position).
- Machine step: a sound when a job is done, and another when it stops early. The **bell** on the **Job** card turns it off.
- Fixed: with a tool-change block that parks the tool, a finish that started right where roughing ended could come down at a slant through the stock. It now goes back over the start point first.
- An emulator to practise the **Machine** step on, with no machine. See [Practise without a machine](how-to/practise-on-the-emulator.md).
- **Nest** can take the gap between parts from their **Toolpaths**: the cutter's width, plus the stock allowance and the finishing pass on both walls. It is one **Gap** choice now: **Set**, **Cutter** (which was **Shared lines**) or **Toolpaths**. See [Nest parts](how-to/nest-parts.md#take-the-gap-from-the-toolpaths).
- After nesting, the form says when a tab is cut away by the part next to it, and offers **Place Holding Strips**. Such a tab no longer counts as holding the part, in the project settings and the export check.
- **Nest** is also under **Job** in the **CAM** half of the tool list.
- **Profile** → **Optimize Path** can have a **Finishing Pass**. The line between two parts is roughed once, then each part gets a finishing lap of its own.
- **Align** → **Distribute** has the same gap, under **Toolpaths**.
- **Nest** packs tighter when parts may turn: it no longer stands a part on its point where lying flat takes less of the board.
- Tabs and holding strips keep off rounded corners too, up to a 10 mm radius. Apply them again to move the ones you have.

## December 28, 2026

- **More than one machine:** **Workshop → Machines**, which was Machine profile, lists your machines. Add, duplicate or delete them, and click one to use it. Each has its own limits, spindle, motion, post-processor, controller address and probe settings, and an icon you choose. The **Machine** step and Search can switch too.
- With more than one machine, **Project settings** has the **Machine** beside the project's name. A project remembers which one it is for. Opened with another machine in use, it says so there and in the export check, and offers to switch. It never switches by itself.
- **Workshop → Export all settings…** and **Import settings…** save and load everything this browser keeps, as a backup or for another computer. They were under Settings File in the machine profile.
- A settings file holds all your machines. Importing one adds its machines beside yours, also from **Export this machine…** (was Export machine only), which now includes the post-processor when it is your own.
- **Workshop → Machines** has **Import** and **Export machines**. The spindles and post-processors of your own that they run on go along. Controller addresses and probe settings do not.
- **Machines** has the controller's address, a host name such as `fluidnc.local` or an IP address.
- The **Text** tool has some fifty fonts, in groups: stencil, sans, serif, script, display, mono and engraving. Search the list by name or by kind. They are part of the app, so they work offline and nothing is fetched from a font service.
- **Add font…** at the foot of the font list adds a TTF, OTF or WOFF file of your own. It stays in your browser: the project holds the letters as drawn, not the font.
- **From this computer…**, below it, takes a font installed on your computer. Chrome, Edge and the desktop app can do this, after asking for permission.
- **Stencil** fonts have bridges that hold the middle of letters such as O and A, to cut them right through.
- Comic Sans MS, Courier New Bold and Times New Roman are gone, as their license does not allow us to pass them on. Text made with them stays as it is until you edit it. It is then redrawn in Comic Neue, Cousine Bold or Tinos.
- Fixed: where two letters of a text overlapped, the overlap was cut as a hole. They are now one outline.
- Fixed: resizing a text whose font was not loaded could redraw it in Roboto, or empty it.
- An imported file lands on the work zero, not in the middle of the stock. The next one goes beside it, 10 mm away, and onto a new sheet when the stock is full. See [Import a drawing or model](how-to/import-a-file.md).
- An STL on a flat board can be stood another way up: select it, and pick **Model axis facing up** in Properties. See [Turn a model the right way up](how-to/import-a-file.md#turn-a-model-the-right-way-up).
- In the Program list, the roughing row of a **3D Profile** or **Rotary Carve** has a delete button too. It deletes both passes, as the one on the finishing row does.
- The browser's **Back** button, or a swipe back, asks before it leaves, and offers to save first. It was the browser's own "Leave site?".
- **Rotary Carve** generates about five to ten times faster.

## December 27, 2026

- **Boolean** and **Along Path** take toolpaths and holding tabs along to the result. They stayed on the hidden originals, cutting the old outline, and said "Toolpath Up to Date".
- **Workshop → Spindles** has **Import** and **Export spindles**, to share the spindles and dial charts you added.
- Machine step: import and export your macros with the buttons beside **Add**. An import shows each macro's G-code and adds it beside yours. Bringing in the **Machine tab** part of a settings file no longer replaces your macros.
- **Machine profile → Settings File → Export machine only…** saves your machine profile alone, with its spindle, to share with someone who has the same machine.
- The Generate button comes before the list of paths, so a long list no longer pushes it down. The same goes for the Modify and Tabs forms.
- **Align** is a tool of its own under **Modify**, with the buttons that were in Properties.
- A toolpath's estimated cut time is at the top right of its form. The Estimate section and the simulate button at the foot are gone.
- Fixed: with every path clicked out of a toolpath's **Paths** list, each was shown twice, as in and as out.
- **Rotary Carve** leaves flat bases and square shoulders flat. The roughing end mill cuts them to size, and leaves its allowance only on the outside for the finishing bit. A tapered bit used to turn them into a cone.
- Fixed: the simulated finish of rotary stock changed a little with the playback speed.
- Fixed: in the 3D view of rotary stock, panning and zooming slowed to a crawl close to a turned part. The part now follows the pointer at any zoom.
- With the grid locked, the locked size is the finest line on the canvas. Zoomed out, heavier numbered lines help you count squares; zoomed in, every line is one locked square and has its number.
- The canvas grid is easier to see, in both themes.
- A toolpath's feed, plunge and spindle override opens in the form, under the line you click, and folds away with **Done**. It was a window.
- A [desktop app](how-to/install-the-desktop-app.md) for Mac, Windows and Linux. It connects to a FluidNC controller with no relay file to install.
- **Desktop app**, from the next version: the top bar is the window's title bar, and drags it. The window opens where you left it, and dialogs and window buttons follow the light or dark theme.
- Desktop app: a real menu bar, with File, Edit, View and Workshop as in the app. On Windows and Linux it stays hidden, as the top bar has the same menus.
- Desktop app: double-click a `.fkam` or `.fkset` to open it. **Save** writes to the open file, **Save as…** to a new one, and the File menu lists recent projects.
- Desktop app: `.fkam` and `.fkset` files have their own icons. (Not with the Linux AppImage.)
- Desktop app: closing with unsaved work asks whether to save it, and after a crash your work comes back.
- Desktop app on Linux: packages for Debian and Ubuntu (`.deb`) and Fedora and openSUSE (`.rpm`), beside the AppImage.
- Desktop app: connecting an AI assistant no longer needs Node.js. The server comes with the app, and the **AI assistant (MCP)** dialog has the lines to copy. (Not in the Linux AppImage.)
- Desktop app: a bar at the top says when an update is ready, and whether to reload FreazyKam or download a new desktop app.
- **File → Open** takes a settings file (`.fkset`) too, and asks what to bring in. A tool set asks for its folder.
- Search (**Ctrl+K**, **⌘K** on a Mac) finds Import, Export SVG or DXF, Undo, Redo and Select all.
- Machine step: on rotary stock, **CCW** and **CW** under the picture of the bar keep it turning at the rpm you set, for sanding. **unwinds** marks the way that undoes the turns a carve has made.
- **Rotary Carve**: choose **Conventional** or **Climb** for passes round the bar, for each bit.
- **Project settings** on rotary stock: the picture of the bar shows the origin where you put it, and the canvas says more clearly where Z0 is.
- **Fit to parts** rounds the stock's size up to the next 10 mm, or half inch in inches, and centres the parts on it.

## December 26, 2026

- **Rotary stock:** in the project settings, switch the stock from a flat board to a round or square bar turned by an A axis. The canvas, the 3D view and the simulator show the bar. If something has to be removed before you can switch, it says what.
- **Rotary Carve** carves STL models all round on the bar, round it or along the grain, with a roughing and a finishing bit. Several models can lie on one bar, each held by its stems.
- **Revolve** turns a line drawn beside the centreline into a 3D model. Edit the line, and the model follows.
- The post-processor's move templates take `{a}`, a rotary's angle, for a controller that calls the axis B or C.
- The Machine step has an **A** card and jog buttons for the rotary, with **Zero A**. **Probe Z** on top of the bar finds its centreline. Beside the map, the bar is shown from its end in the chuck, turning as the machine turns it.
- Machine step: the second set of Zero buttons, under the jog pad, is gone. Zero each axis on its card at the top.
- **Machine profile → Machine Motion** has the A axis's max rate and acceleration, for right run times.
- The grid can be locked at one size: zoom to the size you want and click it in the bar over the canvas. Click again to unlock.
- **Fit to parts**, in the project settings under Stock, makes the stock just big enough for your parts, with the margin you choose. On rotary stock it sizes the bar to the models.
- Toolpath forms are shorter again: a toolpath's feed, plunge and spindle override is in a **Feeds & speeds** window. Click the feed and speed at the foot of a tool's box to open it. The line is there as soon as you generate.
- Simulate: **H**, or **Controls** in the bar over the view, hides the player and readouts for a clean screenshot. Both side panels fold to a strip.
- Hovering a 3D Profile in the Program shows its roughing passes at the roughing bit's width.

## December 24, 2026

- An SVG that doesn't say how big it is now asks, and shows the size each answer gives. It used to be read at 96 to the inch without a word.
- Toolpath forms are shorter: with two tools, one box is open at a time and the other shows a summary, with anything you changed in blue.
- Feeds and speeds are in each tool's own box. 3D Profile's roughing bit now has its own.
- Pocket: **Rows** cuts every straight row the same way, **Climb** or **Conventional**. **Mixed** zigzags as before.
- V-Carve with the V-bit clearing the floor itself works from the middle of each part outward, and cuts matching parts alike.
- An inlay's finishing tool can be added or removed when editing it.
- A depth in percent is of the stock under where the cut starts, so 100% on a pocket's floor goes just through.
- The simulator updates when you change the origin, stock size, Z zero, Z max rate or post-processor.
- A second pocket with corner relief or a negative allowance starts at the stock top where it cuts into the first one's wall.
- A pocket finished with the ball nose that cleared it goes round the walls once, not four extra times at every depth.
- V-Carve: selecting an outline round a shape you have just carved, and generating again, replaces that carve. It used to be left there and cut twice.
- Taking the first part out of a batch and pressing Regenerate keeps the form open, with its Stop button and any error.
- Export, Simulate and Send to card work when every toolpath is out of date; they are regenerated first.
- Deleting a pattern's folder no longer deletes a clock wheel it was made from.
- On a tablet: a long press no longer opens the right-click menu, a tile's seam drags without selecting what is under it, and Click to Place shows the tab under your finger.
- On a Mac, Ctrl+click keeps the whole group selected.
- A flute drawn across a pocket starts on the pocket's floor, and has a **Start** setting like other cuts.
- A pocket shallower than its floor stock is cut by the finishing tool alone.
- The settings file now carries your touch plate and probe speeds, and all your interface preferences. Export a new backup.
- A new gear no longer keeps the last gear's fixed spoke and rim widths.
- Claude can make and edit two-tool cuts (a pocket with a finishing tool, a flat-bottomed V-carve), and set where a cut starts and its feeds and speeds.
- A toolpath that fails when Claude makes it no longer stays in the list as "generating".
- Shapes Claude draws no longer change your shape tool's defaults.
- The Text tool shows its preview under the pointer the first time you use it.
- Position and size stay in inches while you drag, when the app is set to inches.
- Large 3D jobs no longer freeze the page for a moment after each change; run times and checks are worked out in the background.
- Run times follow the machine's acceleration and rapid rate.
- Linked copies and patterns follow every change to their original: a gear's spokes and bore, chamfered corners, a star's inner radius.
- Pattern and nest copies keep their layer and group name.
- Changing a bit's angle or size in the tool library updates the toolpaths that use it.
- In Simulate, a click selects a part and nothing can be moved.
- Opening another toolpath or object asks before closing a form you have changed.
- The feed and spindle sliders keep up with the mouse on large 3D jobs.
- **Machine Axes**, with its Rotate button, is always in view in the Machine profile.
- Post-processors: `{safeZ}` writes the job's safe height in your start, end and tool change G-code.

## December 23, 2026

- Depth can be a percentage of the stock thickness, such as 50%, and follows when the thickness changes.
- **Align & distribute** in Properties: line parts up with each other or the sheet, and space them evenly or by an exact gap.
- The checks warn when parts overlap or are too close together, or the same cut is made twice.
- More routers with their speed charts: Makita RT0702C, Kobalt, Kress and Bosch Colt.
- The DeWalt's dial speeds now follow its manual.
- Each toolpath has its own feed, plunge and spindle override: type a value or drag a slider.
- New toolpaths, shapes and tools are set up on the left; existing ones are edited on the right.
- The tool list has a **Draw** / **CAM** switch, and shows tiles or a list.
- The Toolpaths step is gone: the program is now the **Program** tab in Design, beside **Objects**.
- Stock and job settings are together in **File → Project settings**.
- **Search** (Ctrl+K) finds commands, objects, toolpaths and tools.
- Right-click menus on the canvas and in the lists.
- **Select all on sheet**, and click a sheet's title to select everything on it.
- **Ratio** in Properties keeps width and height in proportion.
- Measure snaps to a shape's points and outline.
- **Regenerate** is only active when it would change something.
- Toolpaths can be edited in Simulate, beside the carve.
- Switch sheets inside Simulate.
- The Machine step shows the job's router speed before you press Start.
- Keyboard jogging in the Machine step.
- Your machine can have a name.
- The shape tile says how many more shapes there are to pick from.
- Fixed: AI assistants reporting that the port is in use.
- Help and guide updated for the new screens.

## December 21, 2026

- Import and export your materials.
- Material "hardness" is now called **Cutting resistance**.

## December 20, 2026

- Setup is split into Stock, Job and Machine profile.
- Tabs and holding strips are together under **Hold-down**.
- Tab Ramp is set with the tabs and strips, not in the Profile.
- Surface: choose **Mixed**, **Climb** or **Conventional** passes.
- The G-code export opens at once, with a spinner while it checks the job.
- 3D Profile fixes.
- New tutorial: [Carve a gnome tray](tutorials/04-gnome-tray.md).

## December 19, 2026

- A new design for the whole app.
- **Corner Relief** on Pocket and Profile: dogbone, minimal or T-bone.
- Material library: edit the built-in materials and add your own.
- Spindle library: add your own spindles and routers.
- Choose a texture and colour for each material.
- The 3D simulation colours the cut by chip load.
- Trackpad: pinch to zoom, two fingers to pan.
- Fixes to pocket lifts, the V-bit limit and the plunge rate.
