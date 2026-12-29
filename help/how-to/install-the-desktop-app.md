# Install the desktop app

The desktop app is FreazyKam as a program for Mac, Windows or Linux. It works the same as in the browser, with one
difference: it connects **straight to your FluidNC controller**, with no relay file to install.

| | Desktop app | [Installed from the browser](install-the-app.md) |
|---|---|---|
| Relay file on the controller | Not needed | Needed, once per controller |
| Works offline | Yes, after the first start | Yes, after the first visit |
| Download | About 120 MB | About 20 MB |
| Security warning when you install | Yes, the first time | No |

## Download it

1. Open the [FreazyKam releases page](https://github.com/RickMcConney/FreazyKam2/releases).
2. Find the newest **FreazyKam desktop**. If you don't see any files, click **Assets** under it.
3. Click the file for your computer:

| Computer | File ends in |
|---|---|
| Mac with Apple Silicon (M1 or later) | `mac-arm64.dmg` |
| Mac with an Intel processor | `mac-x64.dmg` |
| Windows | `win-x64.exe` |
| Linux: Debian, Ubuntu, Mint | `.deb` |
| Linux: Fedora, openSUSE | `.rpm` |
| Any other Linux | `.AppImage` |

Not sure which Mac you have? Choose **Apple menu > About This Mac**. It says **Chip** on Apple Silicon and **Processor** on Intel.

## Install it

You'll see a security warning the first time, because the app isn't signed with a paid certificate. Only allow it if you
downloaded it from the page above.

**Mac:**

1. Open the `.dmg` and drag **FreazyKam** to **Applications**.
2. Open FreazyKam. macOS blocks it. Close the message, and don't move the app to the Trash.
3. Open **System Settings > Privacy & Security**, scroll down and click **Open Anyway**.
4. Confirm, with your password if it asks.

**Windows:**

1. Run the `.exe`.
2. If **Windows protected your PC** appears, click **More info**, then **Run anyway**.

**Linux:**

- **`.deb` or `.rpm`:** open it with your software installer. FreazyKam is then in your applications menu, and opens `.fkam`
  files when you double-click them. If Fedora refuses the `.rpm` with "no signature", install it in a terminal with
  `sudo rpm -i --nosignature` and the file's name.
- **`.AppImage`:** make the file executable, in its **Properties** or with `chmod +x` and the file's name. Then run it.

**The first start needs internet.** After that it opens without.

## Bring your tools and settings

The desktop app starts empty. Your tools, settings and autosaves stay in the browser you used before.

1. In the browser, save your projects as `.fkam` files, and [export your settings](move-your-settings.md).
2. In the desktop app, import the settings file and open your projects.

## Connect to your machine

1. Click **Machine** at the top of the window.
2. Type the controller's address, `fluidnc.local` or its IP address, and click **Connect**.

There is no relay to install and no link window to keep open. If the relay is already on your controller, leave it: the
browser version still uses it. Connect before you start a job.

## Get updates

There are two kinds of update. A bar at the top of the window says which one is ready:

- **A new version of FreazyKam is ready:** click **Reload** when it suits you. There is nothing to install.
- **Desktop app … is available:** the program itself, which changes rarely. Click **Download** and install it over the old one.
  Your projects and settings stay.

**Connected to a machine?** The bar waits until you disconnect, so the buttons under it don't move during a job.

**To look for a new desktop version yourself**, press **Ctrl+K** (**⌘K** on a Mac), type `version` and choose
**Check for a new desktop version…**. On a Mac it is also in the **Help** menu along the top of the screen. It isn't under the
**?** button inside FreazyKam. In version 0.2.1 on Windows and Linux, it is in the **Help** menu at the top of the window.

**Related:** [Install from the browser](install-the-app.md) · [Connect to your machine](connect-to-your-machine.md) ·
[Move your settings](move-your-settings.md)
