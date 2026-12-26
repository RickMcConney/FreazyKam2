# FreazyKam User Guide

FreazyKam turns a drawing into G-code your CNC router can run. It works entirely in
your browser — nothing is uploaded, nothing is installed, and your projects stay on
your own machine.

**[Launch the app →](https://freazykam.com/app/)**

This guide is task-first: each page walks a job from start to finish. For a plain
list of everything the app can do, see the [feature list](../README.md).

---

## Start here

**[1. Quick Start — your first part](01-quick-start.md)**
Draw a coaster, pocket a recess in it, cut it out with holding tabs, simulate the
job, and export G-code. About twenty minutes, and it touches every part of the app
you will use on every job afterwards. The finished project is
[`01-circles.fkam`](01-circles.fkam).

**[Install it, and use it offline](01-quick-start.md#install-it-and-use-it-offline)**
Put FreazyKam in a window of its own that opens with no internet.

---

## Working in the app

| | |
|---|---|
| **[2. The canvas](02-canvas.md)** | Getting around, selecting, Properties, transforms, groups, constraints, the pen tool, point editing, the Modify tools, tracing a picture |
| **[3. Stock, origin and tools](03-stock-and-tools.md)** | Where zero is, which way the machine's axes run, the tool library, the two angle conventions, feeds and speeds |
| **[4. Operations](04-operations.md)** | The shape of every operation form, pick order, Start height, the Objects and Program tabs, regenerating |

## Cutting things out

| | |
|---|---|
| **[5. Cutting with an end mill](05-pockets.md)** | Profile and cut side, holding tabs, the five pocket strategies, trochoidal slotting, drilling, surfacing |
| **[6. V-carving and inlay](06-vcarve-inlay.md)** | V-carve, photo V-carve, the geometry that makes an inlay seat, and fluting to a height profile you draw |
| **[7. 3D work](07-3d.md)** | Importing an STL or a depth-map image, placing it, roughing and finishing a relief |
| **[8. Parametric parts](08-parts.md)** | Gears, escapements, the clock designer, cams, cutting boards, track, joinery (box, finger joint, dovetail seam, bowtie), mazes, spirographs |
| **[9. Nesting](09-nesting.md)** | Packing parts onto a sheet, and leaving the offcut as one usable piece |

## Getting it to the machine

| | |
|---|---|
| **[10. Simulating and exporting](10-export.md)** | The simulator and its readouts, post-processor profiles, the G-code review |
| **[11. When something goes wrong](11-troubleshooting.md)** | Open-path refusals, missing tools, stale operations, wrong size, wrong depth |
| **[12. Running the machine](12-machine.md)** | Driving a FluidNC controller over WiFi: the one-time relay setup, homing and zeroing, jogging, the SD card, running and stopping a job |

## Help from an AI assistant

| | |
|---|---|
| **[13. Working with an AI assistant](13-ai-assistants.md)** | Letting Claude or another MCP-capable assistant draw parts, make toolpaths and check the job for you: setup, what it can and can't do, undo, privacy |

## Boards that need more than one setup

| | |
|---|---|
| **[14. Double-sided and tiled jobs](14-double-sided-and-tiling.md)** | Cutting both faces of a board on dowel pins, and cutting a board longer than the machine in tiles |

## Carving all the way round

| | |
|---|---|
| **[15. Turning a bar: rotary work](15-rotary.md)** | Round and square stock on an A axis: making a model from a line, carving it all round, and zeroing the rotary |

---

## Conventions used here

- **Millimetres are the storage unit.** The top bar has a mm / in switch that changes
  what you see and type; it never changes what is stored. Switching units mid-project
  is safe, and a project saved in inches opens correctly for someone working in mm.
- **Stock** is the material on the table. **Point** is a node on a path. **Tool** is a
  cutter in the library. The app uses these words consistently, and so does this guide.
- Keyboard shortcuts are also listed in the app under the **?** button, top right.
- Screenshots are captured at a fixed viewport so they can be recaptured after a UI
  change and still line up. The rules are in [`images/README.md`](images/README.md).
