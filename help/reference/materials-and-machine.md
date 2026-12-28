# Materials and machine rigidity

## Cutting resistance

How hard a material is to cut, relative to MDF at 0.8. Higher means shallower passes and
gentler feeds. It is not a hardness test such as Janka: the numbers come from cutting
experience — the woods and plastics in steps of about 0.1 — so if a material cuts badly you can move it a step up
or down in **Workshop → Materials**.

| Material | Cutting resistance |
|---|---|
| Cedar | 0.5 |
| Pine | 0.6 |
| HDPE | 0.7 |
| MDF | 0.8 |
| Plywood | 0.9 |
| Walnut | 1.1 |
| Cherry | 1.2 |
| Maple | 1.3 |
| Oak | 1.4 |
| Aluminium | 2.5 (plus max surface speed) |
| Brass | 2.8 (plus max surface speed) |

## How a material looks

In **Workshop → Materials**, every material has a **Texture** and a **Colour**. Both only
change how the stock is drawn, never how it is cut.

| Field | Does |
|---|---|
| Texture | The grain or finish the 3D simulation shows: one of the built-in materials, or **Plain** |
| Colour | The stock's colour over that texture, for black MDF, a dyed plywood or red acrylic. **Back to the texture's colour** clears it |

The colour shows on the material's swatch, in the project settings, on the bed and the Z bar of
the Machine step, and in the 3D simulation, where the texture's grain is tinted to it.

A project opened in a browser that does not have its material brings the texture and
colour along. Where the browser has the same material, cut with the same numbers, it shows
it the way its own library does.

## Sharing materials

In **Workshop → Materials**, **Export materials** saves your own materials and your edits
to the built-ins as a `.fkset` file. A built-in as it ships is in every FreazyKam, so it is
left out. **Import** reads the materials from a `.fkset` and shows what it would change
first:

- a material you don't have is added;
- a built-in you have not edited takes the file's numbers (**Restore default** puts it back);
- a material that differs from one of yours comes in beside it as a copy, so yours is never overwritten;
- a material you already have, with the same numbers, is skipped.

## Machine Rigidity

| Icon | Level | Machine |
|---|---|---|
| 🐌 | 1 · Hobby (light gantry) | Light rail or 3D-printed, belt drive |
| 🐢 | 2 · Light hobby | Entry aluminium extrusion |
| 🐇 | 3 · Prosumer | Stiff hobby machine (default) |
| ⚡ | 4 · Heavy / industrial | Steel frame, ballscrews, real spindle |
| 🚀 | 5 · Commercial CNC | Industrial |

Rigidity scales both chip size and depth per pass.

## Spindle / Router

| Option | Shows dial numbers |
|---|---|
| Controller-set spindle (VFD / PWM) | No (uses the S-word) |
| Manual / fixed speed | No |
| DeWalt DW6xx (DWP611 / D26200) | Yes |
| Makita RT07 (RT0700C / RT0701C) | Yes |
| Makita RT0702C | Yes |
| Kobalt K7TR-03 | Yes |
| Kress / AMB 1050 FME-1 (FME-P) | Yes |
| Kress 800 / 1050 FME | Yes |
| Bosch Colt (PR20EVS / PRC320) | Yes |
| One of your own, from **Workshop → Spindles** | Yes, if it has a dial. Type the RPM at each setting from the router's manual |

Choosing a router with a dial sets **Min Spindle** and **Max Spindle** to its slowest and fastest
dial speeds. **Manage spindles…** opens your spindle library.

To share your own spindles, use **Export spindles** in **Workshop → Spindles**. It saves them as a `.fkset`
file. **Import** reads the spindles from a `.fkset` and shows what it would add first. One with
the name of yours but other speeds comes in beside it as "… (imported)". Importing never changes
which spindle is in use.

## Machine profile fields

Open it with **Workshop → Machine profile**. Each section lists its values while it is
closed. Click its title line to change them. **Safe height** is on the project settings' [Job](../how-to/set-up-the-job.md) card.

| Section | Field | Meaning |
|---|---|---|
| Spindle & Rigidity | Min Spindle · Max Spindle | Spindle range in RPM. Routers bottom out near 10,000. A dial router fills these in from its chart |
| Machine Limits | Table Width · Table Height · Max Z Travel | Travel the export review checks against |
| Machine Motion | Max Feed Rate | Hard ceiling on feed |
| Machine Motion | Accel X/Y · Accel Z · Z Max Rate · Junction Dev. | Used for run-time estimates |
| Machine Motion | A Max Rate · Accel A | The [rotary's](../how-to/carve-on-a-rotary.md) speeds, in degrees. The max rate also limits the feed of a rotary carve |
