# Machine step controls

![The Machine step](../../docs/images/12-machine.png)

## Layout

| Area | Holds |
|---|---|
| Left | The machine in use, Connection, Job, SD card with the Current design, macros |
| Middle | A card per axis with its **Zero**, the **Bed** (map, Z bar, probe light), overrides |
| Right | Jog pad, Home all, Probe Z, **Homing, probe and motors**, **STOP** and **Resume**, console |

## Machine states

Idle · Run · Jog · Hold · Home · Alarm

In **Alarm**, the connection card says what happened and what to do:

| Button | When |
|---|---|
| **Unlock** | Most alarms. Sends `$X` |
| **Reset** | A limit switch hit, a move past the machine's travel, or an emergency stop. The controller ignores `$X` there. It may then ask for homing, with **Unlock** |
| Both | The machine was in Alarm before you connected, so the reason is not known |

## WiFi signal

| Signal | Colour | Meaning |
|---|---|---|
| 60 %+ | Green | Reliable |
| 45–59 % | Amber | May drop |
| Below 45 % | Red | Expect trouble |

## STOP

| While | STOP sends | Result |
|---|---|---|
| Jog, go-to, Safe Z | Feed hold | Stops, cancels move, no alarm |
| Job or console G-code | Feed hold | Pauses. Then Resume or Cancel |
| Homing | Soft reset | Alarm |

Stopping distance at 1200 mm/min: about 1 mm.

**Esc** is STOP while anything moves (a job, a jog, a go-to, a probe). Homing is left to the STOP button.

**Resume**, beside STOP, sends `~` (cycle start): it carries on after any hold, a STOP, a Pause, a program's M0 or one the controller made itself. It turns green while the machine is held.

## Keys

| Key | Does |
|---|---|
| ← → | Jog X by the XY step |
| ↑ ↓ | Jog Y by the XY step |
| Page Up / Page Down | Jog Z by the Z step |
| Esc | Feed hold, while anything moves |

One step per press: holding a key down does not repeat it. The keys do nothing in a text field (the console's ↑ / ↓ are its history), with a dialog open, or while a job runs.

## Home & Zero

**Zero X**, **Zero Y** and **Zero Z** are on the axis cards, **Home all** and **Probe Z** under the
jog pad. **Homing, probe and motors** under them opens the rest:

| Row | Buttons | Does |
|---|---|---|
| Home | All · X · Y · Z | `$H`, `$HX`… |
| Probe | Probe Z · Settings | Touch-plate Z zero |
| Motors | Enable · Disable | Power steppers on/off |
| Go | Safe Z, then X0 Y0 | Needs all three zeroed |

## Type a position

Click the X, Y or Z position on its card, while the machine is Idle, and type a number.

| Button | Does |
|---|---|
| Set | The spot where the tool stands becomes that number. Nothing moves |
| Go | Moves that axis there, at the jog feed. Needs the axis zeroed |

With Z zeroed, **Go** on X or Y goes up to the safe height first. On Z it goes straight there, and is
outlined when that is below the stock surface. **Enter** only takes the number.

## Rotary axis

With rotary stock, or a controller that reports an A axis, there is an **A** card beside X, Y and Z, and an A column beside
Z in the jog pad. They work once the machine is connected and has an A axis in its config file.

| Control | Does |
|---|---|
| A+ · A− | Turn the bar by one step |
| − · + between them | The step: 0.1°, 1°, 10° or 90° |
| CCW · CW, under the bar's picture | Keep turning the bar that way, seen from the tail end, until you click **Stop**. **unwinds** marks the way that takes A back towards machine zero |
| rpm between them | How fast it turns. You can change it while the bar turns. **now** under it is the real speed, orange when the controller won't go as fast as you asked |
| Zero A | Make the angle it stands at A0 |
| Drop *n* turns | On the card after spinning the bar, or a job stopped part way: forget the turns A has wound up, without moving. The angle and its zero stay |

| Stock | Zero A |
|---|---|
| Fresh round bar | At any angle. It does not hold **Start job** back |
| Square bar | With a flat face level on top. **Start job** waits for it |
| A bar already part cut | Don't. It must keep the zero it was cut from |

While the bar keeps turning, the other axes can't be jogged. Jog the tool where you want it first. **STOP** and **Esc** stop the bar
too. Keep the app open and connected: if it is closed, or loses the controller, the bar stops by itself within 15 minutes, not at once.

A rotary program adds a turn to A for every pass and puts it right at the end. If it was stopped before that, the next
job would first unwind them all, so click **Drop** on the A card. The same goes for turns made by **CCW** and **CW**.
[Why turns add up](../explanation/rotary-turns.md).

**Probe Z** takes the plate on top of the bar, a flat face up on a square one. If Z0 is the rotary's centreline, it sets Z0 half the
bar's size below the top, so give the bar's measured size in the project settings first.

## Probe settings

| Setting | Default |
|---|---|
| Plate | Your plate thickness |
| Search | 25 mm |
| Fast | 100 mm/min |
| Slow | 25 mm/min |
| Back-off between touches | 2 mm |
| Lift after | 5 mm |

## Jog steps

| | mm | inch |
|---|---|---|
| XY | 0.1, 1, 10, 50 | 0.001, 0.01, 0.1, 1 |
| Z | 0.1, 0.5, 1, 5 | 0.005, 0.02, 0.05, 0.2 |

## Map rotation

The turning arrow in the **Bed** header, with the angle beside it.

| You sit | Rotate | Up is | Right is |
|---|---|---|---|
| In front | 0° | +Y | +X |
| Right end | 90° | −X | +Y |
| Behind | 180° | −Y | −X |
| Left end | 270° | +X | −Y |

## Z bar

| Mark | Meaning |
|---|---|
| Safe (green dashed) | Safe height |
| Max (blue dashed) | Deepest cut |
| Tool (blue) | Current Z (once zeroed) |

With rotary stock, the bar is shown from its **tail end** instead, in its chuck, with the tool above it:

![The bar in its chuck, seen from the tail end, beside the map with the outline of the loaded job's part](../../docs/images/15-rotary-end-view.png)

| Mark | Meaning |
|---|---|
| The bar and jaws | Turn as A turns. A+ is clockwise, or anticlockwise if the machine's axis runs from the tail to the chuck |
| Purple line | The side that is on top at A0. Dashed until A is zeroed |
| Dashed circle | Deepest cut of the loaded job |
| Safe (green dashed) | Safe height |

On the map, the blue outline is the part the loaded job makes, seen from the side with A at 0, to check it is the right
one. It is drawn on the bar the job was made for, which its G-code names. If that isn't the bar in the open project, the
**Job** card says so: open the job's own project before you zero, as **Probe Z** goes by the project's bar. A program made
before December 29, 2026 doesn't name its bar and is drawn on the project's. Export it again to add that.

If your bar turns the other way from the picture, reverse the A axis in the controller's config. It would carve a mirror image.

## SD card

| Control | Does |
|---|---|
| Send to card | Writes `<project>.nc`, loads it |
| Upload / drop files | Copies files, loads the last |
| Click a file | Loads it (reads only) |
| Bin | Delete (click twice) |
| Eject (on the Job card) | Clears the loaded job |
| Circling arrows | Re-reads the card |

Lines over 80 characters warn. FluidNC stops at over 127.

## Job card

| Button | Does |
|---|---|
| Start job | Start (needs X, Y, Z zeroed and a job loaded; A as well for a job on a square bar) |
| Pause | Feed hold |
| Resume | Continue (also beside STOP, for any hold) |
| Cancel | After pause. No alarm, lifts Z |
| ■ Stop | Soft reset. Alarm |

A checklist under the job shows **Work zero X Y**, **Z zero** and **Tool in spindle**. With a router
or spindle set by hand, it also shows **Router speed**: the dial setting and rpm the
loaded job starts at. Set it, then click the line to tick it. Like the tool reminder, it does not hold
Start back. A job that changes speed lists every speed in order, and keeps the list in view while it runs.

At a tool change the card says **Waiting for you**, with the bit to fit. It is the `(MSG, …)` comment
beside the program's `M0`, so a job from another CAM program can show one too.

While a job runs the card shows how far it is, large, with how long it has run and about how long is left. The G-code holds no times, so "left" carries on the pace so far; it appears after about 20 seconds and starts over if the page is reloaded.

### Sound

A sound plays when a job is done, and a lower one when it stops on an alarm, an error or a lost
connection. Not when you stop it yourself. It also plays with another browser tab in front.

The **bell** on the Job card turns it off and on. Turning it on plays it once. If you reload the page
during a job, click anywhere in it once, or the browser keeps it silent.

## Overrides

| Control | Range |
|---|---|
| Feed | 1 % or 10 % steps, 10–200 %. **Reset** goes back to 100 % |
| Rapid | 25, 50, 100 % |
| Spindle | As Feed (VFD) |
| Router | Shows the dial setting: before Start, the speed the loaded job starts at |

## Console commands

| Command | Does |
|---|---|
| `$X` | Clear alarm (not one that needs **Reset**) |
| `$C` | Check mode (run without moving). Again to exit |
| `[ESP420]` | Status and WiFi signal |
| `[ESP410]` | WiFi networks in range |
| `$Sta/SSID=…` | Set WiFi network |
| `$Sta/Password=…` | Set WiFi password |
| `$Bye` | Restart controller |

| Line prefix | Means |
|---|---|
| `>` | Command FreazyKam sent |
| `◆` (italic) | Button action sent as a control byte |

↑ / ↓ recall the last 50 commands.
