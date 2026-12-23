# Carve a gnome tray

You will make a **gnome trinket tray**: a 3D-carved gnome (pointed hat, nose and beard)
holding five deep compartments for rings, keys and coins, cut out round its outline with
tabs. It puts three kinds of cut in one job, which is how most real projects go: 2D
pockets, a 3D carve from an STL model, and a profile that cuts the part free.

Allow 30 minutes to set it up. The machine time is about 2½ hours, most of it the 3D
finish.

> **Stuck?** The finished project is [`04-gnome-tray.fkam`](../../docs/04-gnome-tray.fkam).
> Open it from the **File** menu to compare.

![The finished tray in the 3D view: five rounded compartments above a carved gnome, cut round its outline](../../docs/images/04-gnome-finished.png)

**You need:**

- The three files for the design: the gnome model
  [`nome_gnome_500k.stl`](../../docs/gnome/nome_gnome_500k.stl) (25 MB), the five pockets
  [`nome_tray_pockets.dxf`](../../docs/gnome/nome_tray_pockets.dxf) and the outline
  [`nome_tray_outline.dxf`](../../docs/gnome/nome_tray_outline.dxf).
- A board at least **305 × 305 mm** (12" × 12") and **32 mm** thick. Cherry is shown here.
- Three bits in your tool library:

  | Bit | Used for |
  |---|---|
  | 1/4" ball nose | The tray pockets |
  | 1/4" end mill, **long reach** (32 mm of cutting length or more) | Roughing the gnome, and cutting the tray out |
  | 5° taper ball nose, 1/16" (1.6 mm) tip | The fine finish on the gnome |

  If one is missing, see [Add a tool](../how-to/add-a-tool.md).

If you haven't made the coaster yet, do [Make your first part](01-first-part.md) first.
This tutorial assumes you know where things are.

---

## 1. Set the stock

1. Click the stock at the top of the tool list on the left. The **project settings** open.
2. Type these values:

   | Field | Value |
   |---|---|
   | Width (X) | `304.8` |
   | Height (Y) | `304.8` |
   | Thickness (Z) | `32` |

3. Under **Origin**, leave X0 Y0 on **Bottom left** and Z0 on **Top of stock**.
4. Pick **Cherry** (or your wood) under **Material**.
5. Close the settings.

> **Inches?** Click **in** at the top of the window and type `12`. The app stores millimetres either
> way.

---

## 2. Import the gnome

1. Click **File → Import file…** and pick `nome_gnome_500k.stl`.
2. The model appears on the canvas as a shaded relief, with its box round it. The
   **Properties** open at the bottom of the right-hand panel.
3. Type:

   | Field | Value |
   |---|---|
   | Rotate | `90` |
   | CX | `152.9` |
   | CY | `96.9` |

   The gnome now lies along the bottom of the stock, his hat curling up on the left.
4. **Don't resize it.** The model is already the right size, and a stretched model carves
   with the wrong depth.

![The gnome model turned 90° and placed along the bottom of the stock, its Properties on the right](../../docs/images/04-gnome-stl.png)

---

## 3. Import the tray drawing

1. Click **File → Import file…** again and pick `nome_tray_pockets.dxf`. If you're asked for units,
   pick **mm**.
2. With all five pockets still selected, type in **Properties**:

   | Field | Value |
   |---|---|
   | Rotate | `90` |
   | CX | `189.3` |
   | CY | `193.0` |

3. Click **File → Import file…** once more and pick `nome_tray_outline.dxf`.
4. Type in **Properties**:

   | Field | Value |
   |---|---|
   | Rotate | `90` |
   | CX | `152.9` |
   | CY | `152.4` |

You now have the tray's outline (green) round everything, and five pockets (red) in the
top of it: four rounded lobes and a round one in the middle. The pockets sit in the gap the
model leaves for them above the beard. On the **Objects** tab, the pockets are in a folder of
their own, `nome_tray_pockets`.

![The outline, the five pockets and the gnome's box together on the stock, nothing cut yet](../../docs/images/04-gnome-layout.png)

---

## 4. Pocket the compartments

1. On the **Objects** tab, click the **`nome_tray_pockets`** folder. All five pockets are
   selected. (The arrow beside it opens the folder, if you want to see them listed.)
2. Click **Add toolpath** in the bar at the bottom of the canvas, then **Pocket**. (Or click
   **CAM** at the top of the tool list, then **Pocket**.)
3. Set:

   | Field | Value |
   |---|---|
   | Depth | `24` |
   | Clearing: tool | 1/4" ball nose |
   | Clearing: Strategy | **Auto** |
   | Clearing: Stepover | `50` % |

4. Under **Finishing**, pick **Same tool — no tool change**. Click the settings under it to
   open them, and set:

   | Field | Value |
   |---|---|
   | Finish Walls | off |
   | Finish Floor | on |
   | Leave on Floor | `0.2` |
   | Stepover | `25` % |
   | Floor Strategy | **Raster** |

5. Click **Generate Toolpath**.
6. Close the form.

Each pocket gets two toolpaths: **Pocket** clears it, then **Pocket Finish** goes over the
floor once more at a fine stepover. The ball nose leaves rounded inside edges, so a ring or
a coin slides out easily.

![The five pockets cleared, the Pocket form open with its Clearing and Finishing boxes](../../docs/images/04-gnome-pockets.png)

---

## 5. Carve the gnome

1. Click the **gnome** (or `nome_gnome_500k` on the **Objects** tab).
2. Click **Add toolpath**, then **3D Profile**.
3. Set:

   | Field | Value |
   |---|---|
   | Model | `nome_gnome_500k` |
   | Boundary | **Inside model outline** |
   | Max Depth | `22` |

4. In the **Carving** box:

   | Field | Value |
   |---|---|
   | Tool | 5° taper, 1/16" tip |
   | Strategy | **Raster** |
   | Stepover (XY) | `25` % |
   | Angle | `0` |
   | Direction | **Mixed** |

5. In the **Roughing — cuts first** box:

   | Field | Value |
   |---|---|
   | Tool | 1/4" end mill |
   | Stepover | `40` % |
   | Step Down | `2` |
   | Angle | `0` |
   | Stock Allowance | `1` |
   | Direction | **Mixed** |

6. Click **Generate Toolpath**. With half a million triangles in the model this takes a
   little while; the button shows the progress.
7. Close the form.

**Inside model outline** keeps the edge of each bit inside the gnome's own outline. The
steep side round the gnome is left for the profile in step 7 to cut, which a straight end
mill does much more cleanly than a ball nose can.

![Roughing (green) and finishing passes over the gnome, the 3D Profile form open](../../docs/images/04-gnome-3d.png)

---

## 6. Add tabs

1. Click the **outline** of the tray.
2. In the tool list, click **CAM**, then **Tabs** under **Hold-down**.
3. Set **Count** `4`, **Length** `10`, **Height** `5`.
4. Click **Apply Tabs**.
5. Drag the tabs along the outline onto smooth stretches: round the top, down the right-hand
   side, under the beard and on the hat. Keep them off the wavy tips of the beard, where
   cleaning up would spoil the carving.
6. Close the form.

The tabs are tall (5 mm) because the part is heavy: the tray is 32 mm of hardwood.

---

## 7. Cut it out

1. Keep the **outline** selected.
2. Click **Add toolpath**, then **Profile**.
3. Set:

   | Field | Value |
   |---|---|
   | Cut Side | **Outside** |
   | Depth | `32` |
   | Tool | 1/4" end mill |
   | Step Down | `2` |
   | Stock Allowance | `-1` |

4. Click **Generate Toolpath**.
5. Close the form.

A **negative** stock allowance cuts 1 mm past the line, into the part. That trims the side
of the carving to a clean vertical wall, so no ragged lip is left where the 3D carve met the
outline.

> **"Exceeds tool Max Z"?** The form warns when the depth is more than the bit's cutting
> length. The library's 1/4" end mill is 25.4 mm (1"), and this cut goes 32 mm deep. Use a
> long-reach bit and set its **Max Depth** in the tool library, or the shank rubs on the
> wall for the last 7 mm.

![Pockets, the gnome carve and the outside profile with its four tabs, the Profile form open](../../docs/images/04-gnome-all.png)

---

## 8. Check the order

Click the **Program** tab at the top of the right-hand panel. It should run:

1. the five **Pocket** and **Pocket Finish** pairs (1/4" ball nose)
2. **3D Profile** roughing (1/4" end mill)
3. **3D Profile** finishing (5° taper)
4. **Profile** (1/4" end mill)

The profile goes **last**: once the tray is cut round, only the tabs hold it, and you don't
want the carving bit pushing on a loose part.

Each row shows its run time. The 3D finish is by far the longest, about an hour.

---

## 9. Watch it cut

1. Click **Simulate** at the top of the window. The stock shows in 3D.
2. Press **Play**. Pick **100×**; this is a long job.

Look for: the floors of the pockets are smooth, the gnome's beard and nose have their
detail, and the outline cut goes all the way through except at the four tabs.

![Part way through the 3D finish: the pockets done, the lower half of the gnome finished and the upper half still roughed](../../docs/images/04-gnome-sim.png)

---

## 10. Export

1. Click **Export G-code**.
2. Read the review. Check the origin lines match how you'll zero, and read any warning:
   it says what to change in the job.
3. Tick **Split into one file per tool change**. You change bits three times: ball nose →
   end mill → taper → end mill.
4. Click **Export**.

**Re-zero Z after every bit change**, on the top of the stock.

> **Tip:** set the taper's Z zero a little **lower** than the other bits'. The taper has a
> 1/4" shank and narrows to a 1.58 mm tip, so it is strong and cuts with almost no
> resistance; it can take 2–5 mm at a pass. Zeroing it a touch low means every finishing
> pass has wood to cut, and none passes over a spot the roughing left high.

---

## 11. Save

Press **Ctrl+S**. The model goes inside the `.fkam`, so the file is large (about 33 MB) but
opens on any computer without the STL.

---

## Done

You've combined three kinds of cut in one job:

1. **2D pockets** from a drawing, with a finishing pass on the floor
2. A **3D carve** from an STL, roughed with an end mill and finished with a fine taper
3. A **profile** with tabs, cut last, trimming the carving's edge

**Next:** [Run your first job on the machine](03-first-cut.md), or browse the
[how-to guides](../README.md#how-to-guides).

**Want to know why?**
- [Why rough with an end mill first?](../explanation/3d-carving.md#roughing)
- [Why a stepover of 25 % and not 50 %?](../explanation/3d-carving.md#scallops)
- [What the Auto pocket strategy does](../explanation/pocket-strategies.md)
- [Why "outside", and what a negative allowance does](../explanation/cut-side.md)
- [All 3D Profile settings](../reference/operations.md#3d-profile)
