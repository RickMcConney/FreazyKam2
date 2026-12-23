# Run your first job on the machine

You will connect to a **FluidNC** controller over WiFi, zero the machine, and cut the
coaster from [the first tutorial](01-first-part.md).

**You need:** a FluidNC controller on your WiFi, and the coaster project open. Allow 20
minutes the first time; most of that is the one-time setup in step 1.

> **Safety:** keep a way to cut power to the machine and router within reach. The app's
> STOP button needs WiFi to work.

---

## 1. Install the relay (first time only)

Follow [Install the relay file](../how-to/install-the-relay.md), then come back here.

## 2. Connect

1. Click **Machine** at the top of the window.
2. Type `fluidnc.local` (or the controller's IP address).
3. Click **Connect**.
4. A small **FreazyKam link** window opens. Leave it open.

The state should read **Idle**.

![The Machine step after connecting](../../docs/images/12-machine.png)

## 3. Home

Skip this if your machine has no limit switches.

1. Under the jog pad on the right, click **Home all**.
2. Wait for the state to return to **Idle**.

## 4. Zero on the stock

1. Fit the 1/4" end mill.
2. Use the **jog arrows** to move the bit over the stock's **bottom-left corner**.
3. Click **Zero X** and **Zero Y**, on the cards at the top.
4. Jog **Z−** until the bit just touches the top of the stock. Use a small step near the
   surface.
5. Click **Zero Z**.

**Work zero X Y** and **Z zero** on the Job card should both be ticked.

## 5. Send the job

1. Under **SD card** on the left, click **Send to card**.
2. Check the **Bed**: the job should sit inside the stock.

## 6. Run

1. Start the router.
2. Click **Start job**.

**To stop:** click **Pause**, wait, then **Cancel**. In an emergency, click the red
**STOP**.

## 7. Finish

1. When the job ends, cut the four tabs with a chisel.
2. Sand the edges.

---

## Done

You've cut your first part.

**Learn more:**
- [Find Z with a touch plate](../how-to/probe-z.md) instead of by eye
- [Turn the map to match where you sit](../how-to/rotate-the-map.md)
- [All the Machine step's controls](../reference/machine-tab.md)
