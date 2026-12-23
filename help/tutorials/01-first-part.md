# Make your first part

You will make a **coaster**: a 100 mm disc with a 3 mm recess, held by tabs so it can't
fly loose. It takes about 10 minutes.

> **Prefer to watch?** [This tutorial as a 4-minute video](https://youtu.be/XWXQmcoXm5g), narrated, with captions.
> The video shows an older layout of the app; the steps are the same.

> **Stuck?** The finished project is [`01-circles.fkam`](../../docs/01-circles.fkam).
> Open it from the **File** menu to compare.

![The app on opening: the tool list on the left with the stock at its head, the stock on the canvas, the Objects and Program tabs on the right](../../docs/images/01-empty.png)

---

## 1. Set the stock

1. Click the stock at the top of the tool list on the left. The **project settings** open.
2. Type these values:

   | Field | Value |
   |---|---|
   | Width (X) | `150` |
   | Height (Y) | `150` |
   | Thickness (Z) | `12` |

3. Under **Origin**, leave X0 Y0 on **Bottom left** and Z0 on **Top of stock**.
4. Pick your wood under **Material**.
5. Click **×** to close the settings.

---

## 2. Draw two circles

1. In the tool list on the left, click the arrow beside the shape tile, then **Circle** under **Shapes**.
2. Set **Diameter** to `100`.
3. Click in the middle of the stock. The circle is placed centred where you click, and its
   **Properties** open at the bottom of the right-hand panel.
4. Click on **the same spot** again. A second circle is placed on top of the first.
5. In **Properties**, change its **Ø** to `80`.
6. Press **Esc** to stop drawing circles.

You now have two circles, one inside the other. Check both read **CX** `75` and **CY**
`75` in **Properties**; type them if not.

![Two circles on the stock, the inner one selected with its Properties open](../../docs/images/01-two-circles.png)

---

## 3. Pocket the recess

1. Click the **inner circle**.
2. Click **Add toolpath** in the bar at the bottom of the canvas, then **Pocket**. (Or click
   **CAM** at the top of the tool list, then **Pocket**.)
3. Set:

   | Field | Value |
   |---|---|
   | Depth | `3` |
   | Clearing: tool | 1/4" end mill |

4. Leave everything else as it is.
5. Click **Generate Toolpath**.
6. Click **×** to close the form.

The pocket appears on the **Program** tab on the right, with its run time.

![The pocket toolpath filling the inner circle, the circle's row under Objects tagged Pocket](../../docs/images/01-pocket-toolpath.png)

---

## 4. Add tabs

1. Click the **outer circle**.
2. In the tool list, click **CAM**, then **Tabs** under **Hold-down**.
3. Set **Count** `4`, **Length** `8`, **Height** `2`.
4. Click **Apply Tabs**.
5. Click **×**.

---

## 5. Cut it out

1. Keep the **outer circle** selected.
2. Click **Add toolpath**, then **Profile**.
3. Set:

   | Field | Value |
   |---|---|
   | Cut Side | **Outside** |
   | Depth | `12.5` |
   | Tool | 1/4" end mill |

4. Click **Generate Toolpath**.
5. Click **×**.

You'll see four gaps in the outline. Those are the tabs.

![The Profile form open, the outside profile round the outer circle with four tabs, the pocket inside](../../docs/images/01-profile-tabs.png)

---

## 6. Check the order

Click the **Program** tab at the top of the right-hand panel. **Pocket** should be above
**Profile**. If not, drag it up.

---

## 7. Watch it cut

1. Click **Simulate** at the top of the window. The stock shows in 3D.
2. Press **Play**.

![The 3D simulation part way through: the recess cut, the outline being cut round it](../../docs/images/01-sim-3d.png)

Click **Design** when you're done to go back to drawing.

---

## 8. Export

1. Click **Export G-code** at the top right.
2. Read the review. Check the origin lines match how you'll zero the machine. It notes that
   the cut goes through the stock: that's expected, and it's what the tabs are for.
3. Click **Export anyway**.

The `.gcode` file is in your downloads folder.

---

## 9. Save

Press **Ctrl+S** (or **File → Save as…**) and name the file. This `.fkam` file keeps
everything, so you can edit it later.

---

## Done

You've used the five steps every job follows:

1. Set the stock
2. Draw
3. Select, add a toolpath, generate
4. Check the order and simulate
5. Export

**Next:** [Carve a picture in 3D](02-carve-a-picture.md), or browse the
[how-to guides](../README.md#how-to-guides).

**Want to know why?**
- [Why "outside"?](../explanation/cut-side.md)
- [Why 12.5 mm deep on 12 mm stock?](../explanation/zero-and-depth.md)
- [Why pocket before profile?](../explanation/operations.md)
