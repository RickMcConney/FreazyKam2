# Practise without a machine

The **emulator** is a small program that pretends to be a FluidNC controller. Use it to learn the
**Machine** step, or to try a job with a tool change, with nothing to break.

## 1. Get it

1. Install [Node.js](https://nodejs.org) 18 or later, if you don't have it.
2. Download these two files into the **same folder** (the download button is at the top right of
   each page):
   - [mock-fluidnc.mjs](https://github.com/RickMcConney/FreazyKam2/blob/main/controller/mock-fluidnc.mjs)
   - [relay.html](https://github.com/RickMcConney/FreazyKam2/blob/main/controller/relay.html)

Have the FreazyKam source code? Both are in its `controller` folder.

## 2. Start it

Open a terminal in that folder and run:

```
node mock-fluidnc.mjs
```

It says `mock FluidNC: http://localhost:8080/…`. Leave the terminal open.

## 3. Connect

1. Click **Machine** at the top of the window.
2. In the card at the top left, type `localhost:8080` as the address.
3. Click **Connect**, and leave the **FreazyKam link** window open.

The card shows **fluidnc-mock** and **Idle**. There is no relay to install.

## 4. Run a job

1. Click **Zero X**, **Zero Y** and **Zero Z**.
2. Click **sample.nc** on the SD card, or [send your own design](run-a-job.md).
3. Click **Start job**.

Jogging, homing, probing, pausing, overrides and tool changes work as well.

## Stop it

Press **Ctrl+C** in the terminal. That empties its SD card and forgets its zeros, so send your job
and zero again next time.

## Options

Put these in front of the command, for example `MOCK_A=1 MOCK_Z_TOP=100 node mock-fluidnc.mjs`.

| Option | Does |
|---|---|
| `MOCK_A=1` | Adds a rotary A axis |
| `MOCK_Z_TOP=100` | Room above the starting height, in mm (normally 30) |
| `MOCK_HOMING=0` | A machine with no homing switches |
| `HTTP_PORT=8090` | Another port, if 8080 is taken. Connect to `localhost:8090` |

In Windows PowerShell, set them first: `$env:MOCK_A=1; node mock-fluidnc.mjs`.

## It won't connect?

| Check | Fix |
|---|---|
| Is the terminal still open, with no error? | Start it again |
| `EADDRINUSE` in the terminal | Something else uses the port. Use `HTTP_PORT` |
| No link window | Allow pop-ups for FreazyKam |
| Running FreazyKam from source | Open it on port 5173, as the link refuses most others |

## What it can't tell you

It moves at the feed with no acceleration, so a real job takes longer. It doesn't know your table's
limits, your clamps or your bits. A job that runs here still needs a
[simulation](simulate-a-job.md) and a careful first run on the machine.

**Related:** [Connect to your machine](connect-to-your-machine.md) · [Send and run a job](run-a-job.md)
