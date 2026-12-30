# Send and run a job

## Send the design you have open

1. In the **Machine** step, under **SD card**, click **Send to card**. (**Send to machine** in
   Simulate does it too.) On [several sheets](use-several-sheets.md), it sends the sheet you
   picked in Design or Simulate.
2. Check the **Bed**. The job should sit inside the stock. A **Runs off the stock** warning means
   it doesn't.

## Or run a file

- **From the card:** click it in the list.
- **From your computer:** click **Upload**, or drag files onto the list.
- **A G-code file you opened in FreazyKam:** it has a row of its own above the design. **Send to card** on that row sends it as it
  is. For a job split into one file per tool, open them all and send each in turn. The project's own toolpaths go only from
  the **Whole design** row.

## Run

1. [Zero X, Y and Z](home-and-zero.md).
2. Fit the bit the job needs, and click **Tool in spindle** on the Job card to tick it.
3. Start the router. If its speed is set by hand, the card shows the **Router speed** to set.
4. Click **Start job**.

A progress bar shows how far through the job you are.

At a tool change the card says **Waiting for you** and names the bit to fit. Click **Resume** when
you are done.

A sound tells you when the job ends. The **bell** on the Job card turns it off.

## Start job is greyed out?

| Check | Fix |
|---|---|
| X, Y and Z not all zeroed | Zero them |
| No job loaded | Send or click a file |
| Card busy | Wait for upload to finish |

**Related:** [Pause, stop or end a job](stop-a-job.md)
