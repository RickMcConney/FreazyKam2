# FreazyKam and other CAM software

What other CAM programs for CNC routers cost, what they do, and when one of them suits you
better than FreazyKam.

Checked on **December 31, 2026**, from what each maker publishes. Prices are in US dollars, before tax.
They change, so follow the link before you buy.

**Not listed** means the maker's pages we read don't mention it. The program may still do it.

## Free programs

| Program | Runs on | What is free | Good to know |
|---|---|---|---|
| **FreazyKam** | Every desktop OS (Mac, Windows, Linux), in the browser or as a desktop app | Everything. You may sell what you make | No account and no telemetry. Works offline after the first visit. The source is public, but you may not sell the software itself |
| [FreeCAD](https://www.freecad.org) (CAM workbench) | Every desktop OS (Mac, Windows, Linux) | Everything. Open source | Full 3D CAD. You model the part first, then make toolpaths from the model |
| [Kiri:Moto](https://grid.space) | Browser; desktop app | Everything. Open source | No account, works offline. Also slices for 3D printers and laser cutters |
| [Carbide Create Core](https://carbide3d.com/carbidecreate/core-vs-pro/) | Mac, Windows | The Core version, for Carbide 3D machines (Shapeoko, Nomad) | No standard G-code for other machines; that needs Pro |
| [Easel Basic](https://easel.com) | Browser | One carve or G-code export a week | Needs an account. V-carving and 3D carving are in Pro |
| [Autodesk Fusion](https://www.autodesk.com/products/fusion-360/personal) for personal use | Mac, Windows | Non-commercial use only | 10 editable documents. Rapid moves run at feed rate and there are no automatic tool changes. Called **Starter** from January 28, 2027 |
| [Estlcam](https://www.estlcam.de) | Windows | Every function, for as long as you like | Opening and saving take longer and longer until you buy a licence |

## Paid programs

| Program | Runs on | Price | Good to know |
|---|---|---|---|
| [Estlcam](https://www.estlcam.de/estlcam.php) | Windows | $59 once | One year of updates; another year is $23 |
| [Easel Starter](https://easel.com) | Browser | $8 a month or $72 a year | 20 carves or exports a week. No V-carving |
| [Easel Pro](https://easel.com) | Browser | $24 a month, $216 a year or $599 for three years | No weekly limit |
| [MillMage](https://lightburnsoftware.com/pages/which-version-of-millmage-do-i-need) | Mac, Windows | Core $99, Pro $199, once | One year of updates; another year is $40. V-carving and relief carving need Pro. 30-day trial |
| [Carbide Create Pro](https://carbide3d.com/carbidecreate/core-vs-pro/) | Mac, Windows | $120 a year or $360 once | G-code for any machine. 14-day trial |
| [Vectric Cut2D](https://www.vectric.com/products/cut2d/) | Windows | Desktop $149, Pro $449, once | Flat work: no V-carving toolpath |
| [Vectric Spark](https://www.vectric.com/products/spark/) | Mac | $200 once | Router and laser. 2D cutting and V-carving |
| [Vectric VCarve](https://www.vectric.com/products/vcarve/) | Windows | Desktop $349, Pro $699, once | Desktop cuts up to 24" × 24" without tiling |
| [Vectric Aspire](https://www.vectric.com/compare/) | Windows | $1,995 once | VCarve Pro plus 3D modelling and sculpting |
| [Carveco Maker](https://carveco.com/purchase/purchase-carveco/) | Windows | $17.50 a month or $180 a year | 30-day trial |
| [Carveco Maker Plus](https://carveco.com/purchase/purchase-carveco/) | Windows | $50 a month, $540 a year or $1,500 once | Adds sculpting, nesting and toolpath templates |
| [Autodesk Fusion](https://www.autodesk.com/products/fusion-360/overview) | Mac, Windows | $85 a month or $680 a year | Full 3D CAD. From January 28, 2027 that price is the **Standard** plan, with 3-axis CAM; 3+2 axis is in **Professional**, $1,150 a year |

## Features: free programs

| | FreazyKam | FreeCAD | Kiri:Moto | Carbide Create Core | Easel Basic |
|---|---|---|---|---|---|
| Draw in the program | Yes, 2D | Yes, 2D and 3D | Not listed | Yes, 2D | Yes, 2D |
| Profile, pocket | Yes | Yes | Yes | Yes | Yes |
| V-carving | Yes | Yes | Approximated by a pocket | Yes | No |
| V-carved inlays | Yes | Not listed | Not listed | Yes | No |
| 3D carving | Yes, from an STL or a depth map | Experimental | Yes | No | No |
| Rotary axis | Yes, FluidNC and Grbl-type | Experimental | Yes, indexed | Not listed | Not listed |
| Nesting | Yes | Not listed | Not listed | Not listed | No |
| Tiling (long boards) | Yes | Not listed | Not listed | No | No |
| Preview of the cut | Yes | Yes | Yes | Yes | Yes |
| Runs the machine | FluidNC only | Not listed | Not listed | With Carbide Motion, Carbide 3D machines only | Yes |
| [AI assistant (MCP)](../explanation/ai-assistants.md) | Yes, for drawing and toolpaths | Through third-party add-ons | Not listed | Not listed | Not listed |

## Features: paid programs

| | FreazyKam (free) | Estlcam | MillMage Pro | Easel Pro | Carbide Create Pro | VCarve Desktop | VCarve Pro | Carveco Maker |
|---|---|---|---|---|---|---|---|---|
| V-carving | Yes | Yes | Yes | Yes | Yes | Yes | Yes | Yes |
| V-carved inlays | Yes | Not listed | No, announced | Yes | Yes | No | Yes | Not listed; has an inlay wizard |
| 3D carving | Yes, from an STL or a depth map | Yes, from an STL | Yes, from a depth map or a 3D model | Yes | Yes | Yes, one imported model per job | Yes, one imported model per job | Yes |
| 3D modelling | No, only revolving a line | Not listed | Not listed | Not listed | Yes | No, see Aspire | No, see Aspire | Yes; sculpting is in Maker Plus |
| Rotary axis | Yes, FluidNC and Grbl-type | Not listed | Not listed | Not listed | Not listed | Yes | Yes | Yes |
| Nesting | Yes | Not listed | Yes | Yes | Not listed | No | Yes | No, see Maker Plus |
| Tiling (long boards) | Yes | Not listed | Not listed | Yes | Yes | Yes | Yes | Not listed |
| Two-sided jobs | Yes | Not listed | Not listed | Not listed | Not listed | Yes | Yes | Not listed |
| Preview of the cut | Yes | Not listed | Yes | Yes | Yes | Yes | Yes | Yes |
| Runs the machine | FluidNC only | Yes, through USB control hardware | Yes: Grbl, grblHAL, FluidNC, Duet, Smoothieware | Yes | With Carbide Motion, Carbide 3D machines only | Yes, Grbl | Yes, Grbl | No |
| [AI assistant (MCP)](../explanation/ai-assistants.md) | Yes, for drawing and toolpaths | Not listed | In beta, for shapes and cut settings | Not listed | Not listed | No | Yes | Not listed |

Fusion is not in these tables: we could not check it feature by feature. It does have its own
[MCP server](https://help.autodesk.com/cloudhelp/ENU/Fusion-MCP/files/FMCP-OVERVIEW.htm) for AI assistants.

## When another program suits you better

| You want to… | Look at |
|---|---|
| Design in full 3D, or cut from a CAD model | FreeCAD, Fusion |
| Sculpt your own reliefs | Vectric Aspire, Carveco Maker Plus |
| Tilt the tool or the work (3+2 axis) | Fusion, on a paid plan that has it |
| Run a machine that has no FluidNC from the same program | Easel, Estlcam, MillMage, Vectric VCarve (Grbl) |
| Use one program for a router and a laser | Kiri:Moto, Vectric Spark |

## When FreazyKam suits you

- You cut flat parts, signs, inlays, reliefs or turned pieces on a 3-axis router, with or without a rotary.
- You want nesting, V-carved inlays, tiling and 3D carving without paying or signing up.
- You want a program that runs on every desktop OS (Mac, Windows, Linux), and on a tablet.
- You want no telemetry. FreazyKam has no analytics and no tracking, and it uploads none of your drawings.
  Only an [AI assistant you connect yourself](../explanation/ai-assistants.md#privacy) can read your project.
- Your controller runs FluidNC, so FreazyKam can run the machine as well.

With another controller, export the G-code and send it with the program you use now. There are
post-processors for Grbl, grblHAL, LinuxCNC, Mach3 and UCCNC.

## Names and trademarks

The names of the other programs and companies on this page are trademarks of their respective
owners. They are used here only to say which program is meant. FreazyKam is not connected with these companies, and they
have not checked or approved this page.

**Related:** [Operations and their settings](operations.md) · [File formats](file-formats.md) · [Post-processor settings](post-processor.md) · [Make your first part](../tutorials/01-first-part.md)
