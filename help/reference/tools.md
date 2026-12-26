# Tool types and the tool table

Open the library with **Workshop → Tool library**. The table lists the tools of one folder with
their main numbers; click a heading to sort. Click a tool to see and change its settings on the
right.

## Tool settings

| Setting | Meaning |
|---|---|
| Name | Your label. Click it, at the top, to change it |
| Type | End Mill, Bull Nose, Ball Nose, V-bit, Taper End Mill, Drill. Decides which operations offer it |
| Diameter | Cutting diameter. **Taper: Tip diameter** |
| Included angle · Angle per side · Corner radius | V-bit · Taper · Bull nose |
| Flutes | Cutting edges |
| Rated chip load | Maker's rated chip load per tooth. Blank = none |
| RPM | Spindle speed, with the dial setting when the machine profile has a router with a dial |
| Feed | Cutting feed |
| Plunge | Plunge feed |
| Max depth | Usable cutting length |
| Material table | The feeds Auto Feeds would use in each material. Read-only |

## Which operations offer each type

| Type | Offered to |
|---|---|
| End Mill | Profile, Pocket, Trochoidal, Surface, Drill (peck and helical), Inlay (roughing and finishing), 3D Profile and Rotary Carve (finishing and roughing), Nest (Shared lines) |
| Bull Nose | Profile, Pocket, Trochoidal, Drill (peck), 3D Profile and Rotary Carve (finishing and roughing) |
| Ball Nose | Profile, Pocket, Trochoidal, Drill (peck), 3D Profile and Rotary Carve (finishing and roughing), Fluting |
| V-bit | Profile, V-Carve, Photo V-Carve, Drill (peck), Inlay (finishing), Fluting |
| Taper End Mill | Profile, V-Carve, Drill (peck), Inlay (finishing), 3D Profile and Rotary Carve (finishing), Fluting |
| Drill | Drill (peck) |

The same, by operation:

| Operation | Offers |
|---|---|
| Profile | End Mill, Bull Nose, Ball Nose, V-bit, Taper |
| Trochoidal | End Mill, Bull Nose, Ball Nose |
| Pocket | End Mill, Bull Nose, Ball Nose |
| Drill: Peck at Points | Any tool (warns for an end mill, ball nose or taper) |
| Drill: Helical (Circle) | End Mill |
| Surface | End Mill |
| V-Carve | V-bit, Taper |
| Photo V-Carve | V-bit |
| Inlay: Clearing | End Mill |
| Inlay: Finishing | V-bit, Taper, End Mill, or None |
| 3D Profile, Rotary Carve: Finishing | Ball Nose, Bull Nose, Taper, End Mill |
| 3D Profile, Rotary Carve: Roughing | Ball Nose, Bull Nose, End Mill, or None |
| Fluting | V-bit, Taper, Ball Nose |
| Nest: Shared lines | End Mill |

**Max depth never hides a tool.** Going too deep shows *Exceeds tool Max Z*.

## Angle conventions

| Type | Stored angle | Example |
|---|---|---|
| V-bit | **Included** (whole opening) | 60° = 30° each side |
| Taper | **Per side** | 5° per side = 10° included |

## Bull nose

| Corner radius | Cuts like |
|---|---|
| 0 | End mill |
| Ø ÷ 2 | Ball nose |
| Default on switching type | Ø ÷ 4 |

In a pocket, keep stepover below the flat width (Ø − 2 × the corner radius).

## Folders

| Action | How |
|---|---|
| Rename | Double-click its name |
| Delete | Hover it, then the bin (My Tools can't be deleted) |
| Move a tool | Select it, then **Move to…** |
| Copy to My Tools | Select it, then **Copy to My Tools** (imported folders) |
| Export a folder | **Export folder** → `.fkset` |
| Restore defaults | **Restore defaults** (My Tools only; tools in use are kept) |
