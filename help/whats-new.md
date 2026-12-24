# What's new

Newest first. The date at the bottom right of the app is the version you have.

## December 24, 2026

- **Machine Axes**, with its Rotate button, is always in view in the Machine profile, no longer inside Machine Motion.
- With a dialog open, keys no longer jog the machine or change the drawing behind it, and Esc closes only the dialog. Esc still stops a moving machine.
- Changing the safe height updates every toolpath at once, 3D Profile, Surface and Inlay included, with no regenerating.
- A depth in percent is of the stock under where the cut starts, so 100% on a pocket's floor goes just through instead of a pocket's depth too deep.
- Changing a bit's angle or size in the tool library updates the toolpaths that use it. V-carves used to keep the old angle.
- Turning a V-bit into a taper in the library starts at 5° per side, not at the V-bit's 60°.
- Adding a finishing tool to pockets made one at a time no longer cuts one of them twice as deep.
- An inlay's finishing tool can be added or taken away when editing it, and its wall cut comes and goes with it.
- Ticking or unticking **Optimize Path** and generating again replaces the earlier profiles instead of cutting the parts twice.
- Pocket: **Rows** cuts every straight row of a Raster or Auto fill the same way, **Climb** or **Conventional**. **Mixed**, the zigzag, is still the default.
- Toolpath forms are shorter: with two tools, one box is open at a time and the other sums itself up, with anything not at its default in blue. Each tool's feeds and speeds are in its own box, both halves of an inlay included.
- The feed and spindle sliders follow the mouse on large 3D jobs, and the time estimate and checks catch up sooner after a change.
- V-Carve with the V-bit clearing the floor itself: each part of the shape is cleared from its widest middle out, and like parts are cut alike. It used to start in a corner by the wall in places, and to cut a slot from one middle to the next.
- 3D Profile: the roughing bit has a feed, plunge and spindle override of its own.
- A new Drill starts at **Auto**, not at the last drilling's start height.
- In Simulate, a click on a part selects it and nothing can be moved. The arrow keys only step through the program.
- **Space** + drag pans in Design after a visit to Simulate too, and leaving Simulate pauses the playback.
- Opening another toolpath or object asks before closing a form you have changed. Corners, Tiling and Double-Sided no longer ask about changes already made.
- Importing a file or opening a project from the Machine step shows the drawing.
- Post-processors: `{safeZ}` writes the job's safe height in the start, end and tool change G-code. The built-ins go home at it, and the checks warn when your own post goes lower.
- A tiled job keeps the cuts that run past the two ends of the board.
- The checks see a part cut free from the floor of a recess, and no longer count a toolpath that failed.
- After an error the app shows a crash screen with Continue, where it could go blank.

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
