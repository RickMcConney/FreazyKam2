# Set up your post-processor

The post-processor writes G-code in your controller's dialect.

1. Open **Workshop → Post-processor**.
2. Click the profile that matches your controller:

   | Controller | Profile |
   |---|---|
   | FluidNC | **FluidNC (mm)** (default) |
   | LowRider | **LowRider (mm)** |
   | Most other hobby machines | **Grbl (mm)** |
   | Grbl in inches | **Grbl (inches)** |
   | grblHAL | **grblHAL** |
   | LinuxCNC | **LinuxCNC** |
   | Mach3 | **Mach3** |
   | UCCNC | **UCCNC** |
   | Other | **Generic** |


The profile you click is the one your G-code is written with.

![The post-processor settings](../../docs/images/10-post-processor.png)

## Change a profile

1. Click **Duplicate** to keep the original.
2. Edit the copy.

Edited a built-in by mistake? Click its **Reset** button.

## Common changes

| Want | Change |
|---|---|
| Inch output | **Unit mode** (the mm / in switch in the top bar does not affect the file) |
| No arcs (G2/G3) | Turn off **Output arc moves** |
| Different tool-change behaviour | **Tool change G-code** (default pauses with M5/M0) |

**Related:** [All post-processor settings](../reference/post-processor.md)
