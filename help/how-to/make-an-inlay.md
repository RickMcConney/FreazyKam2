# Make an inlay

An inlay is two cuts on two boards: a **socket** (female) and a **plug** (male) that fits it.

**You need:** an end mill and a **V-bit**. A taper also works, but leaves a visible
hairline gap. An end mill as the finishing tool gives flat walls instead of sloped ones.

## Cut the socket

1. Select your design.
2. In the tool list, click **CAM**, then **Inlay**.
3. Under **Half**, pick **Female (Socket)**.
4. If **Invert** appears, read the note beside it. Make sure it names the right part as the
   plug.
5. Set **Inlay Depth** and **Glue Gap**.
6. Pick an end mill under **Clearing** and your V-bit under **Finishing**.
7. Click **Generate Female Toolpath**.

![The Inlay form set to Female beside the word TEST, with the socket toolpaths filling the letters](../../docs/images/06-inlay-female.png)

## Cut the plug

1. Open **Inlay** again with the same design selected.
2. Under **Half**, pick **Male (Plug)**.
3. Keep the **same tool** under **Finishing**.
4. Tick **Mirror** if the design has text or isn't symmetrical.
5. Click **Generate Male Toolpath**.

Cut it on the second board.

## Glue up

1. Flip the plug and press it into the socket with glue.
2. Let it cure.
3. Plane or sand down to the socket board's face.

The export review warns you if the plug doesn't match the socket.

**Related:** [Why inlays fit](../explanation/inlays.md) ·
[All Inlay settings](../reference/operations.md#inlay)
