# Carve a 3D model (STL)

1. Click **File → Import file…** and pick the `.stl`.
2. The model appears as a shaded relief with its box round it. Move and resize it to place the carve.
   **Resize evenly** (corner handle) or the depth will be distorted.
   Lying on its side, or upside down? In **Properties**, change **Model axis facing up**: see
   [Turn a model the right way up](import-a-file.md#turn-a-model-the-right-way-up).
3. In the tool list, click **CAM**, then **3D Profile**.
4. Set:

   | Field | Value |
   |---|---|
   | Model | your STL (listed under *STL*) |
   | Max Depth | How deep it may go |
   | Roughing | A bigger ball nose, a bull nose or an end mill (optional) |
   | Finishing | Ball nose, bull nose or taper |
   | Finishing: Strategy | **Raster** (or **Waterline**) |
   | Finishing: Stepover (XY) | 10–20 % for a good finish |

   Click the list of values under a tool to change its settings.

5. Click **Generate Toolpath**.
6. Click **Simulate** and watch it in **3D** before cutting.

![Finishing passes at 45° and roughing passes at 135° crossing on a rosette](../../docs/images/07-3d-rasters.png)

*Finishing (green) at 45°; roughing (red) defaults to 90° from it, at 135°.*

The top of the model sits at the top of the stock. Undercuts can't be carved.

**Picture instead of STL?** Follow [Carve a picture in 3D](../tutorials/02-carve-a-picture.md).

**Related:** [How 3D carving works](../explanation/3d-carving.md) ·
[All 3D Profile settings](../reference/operations.md#3d-profile)
