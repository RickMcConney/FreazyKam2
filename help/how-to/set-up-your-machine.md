# Set up your machine

The **machine profile** describes your router: how far and how fast it moves, how stiff it
is, and its spindle. It stays in this browser. Opening a project never changes it, and it
is not saved in one, so a project you share does not carry your machine's settings.

Open it from any of these:

- the machine's card, at the top of the **Machine** step;
- **Workshop → Machines**;
- the machine link under an operation's feeds.

| Section | Holds |
|---|---|
| **Spindle & Rigidity** | Machine rigidity, the spindle or router, its speed range and dial |
| **Machine Limits** | Table width and height, and Z travel |
| **Controller** | The address of its FluidNC controller: a host name such as `fluidnc.local`, or an IP address. It is the one on the **Machine** step |
| **Machine Axes** | Which way the machine's axes run: press **Rotate** until the picture matches |
| **Machine Motion** | Max feed, rapid rate, accelerations, Z max rate, junction deviation, and the A axis's max rate and acceleration |
| **Settings File** | Export or import everything this browser keeps, or restore the machine defaults |

## More than one machine

Click **Add machine**, top right. From then on, the machine profile lists your machines on the
left. Click one to use it: the
profile shows its settings, and every change you make is kept with it.

- **New machine** adds one with the default settings. **Duplicate** copies the one in use.
- Beside the name, pick an icon to tell your machines apart: a gantry router, a desktop router,
  a column mill or a rotary. It changes nothing else.
- To delete one, first use another, then press the bin beside its name.

**Export machines** saves them all in one file, with the spindles and post-processors of your own that
they run on. **Import**, top right, adds the machines in a file beside yours, and shows what comes in first.
Controller addresses and probe settings are not in the file.

Each machine also keeps its own post-processor, controller address, limit switches and probe
settings. Your tools, materials, spindles, macros and jog steps are shared by all of them.

With two or more machines, you can also choose one at the top of the **Machine** step, or search
for its name with **Ctrl+K** (**⌘K** on a Mac). Disconnect first: while a controller is
connected, the machine cannot be changed.

Toolpaths that depend on the machine's rigidity are generated again when you change machine.

**Post-processor…**, top right, opens the post-processor.

**Related:** [Tune feeds and speeds](tune-feeds-and-speeds.md) ·
[Move your settings to another computer](move-your-settings.md) ·
[Materials and machine](../reference/materials-and-machine.md)
