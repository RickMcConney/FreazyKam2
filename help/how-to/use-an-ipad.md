# Run your machine from an iPad

On an iPad you open FreazyKam **from the controller**, not from freazykam.com. The link to the
machine then needs no second window, which would cover the app on an iPad.

You need FluidNC on your WiFi, and an iPad on the same WiFi with internet.

## 1. Put the relay file on the controller (once)

Follow [Install the relay file](install-the-relay.md). You can do it from a computer or the iPad.

**Did it before December 30, 2026?** Download the file again and upload it over the old one. The
old file works on a computer only.

## 2. Open FreazyKam from the controller

In Safari on the iPad, type this address, with the `http://`:

```
http://fluidnc.local/flash/freazyKam.html#app
```

FreazyKam fills the page. If the address doesn't open, use the controller's IP address instead of
`fluidnc.local`, such as `http://192.168.1.50/flash/freazyKam.html#app`.

## 3. Connect

1. Tap **Machine** at the top. On a narrow screen it is the third icon.
2. Tap **Connect**. The address is already filled in.

The state shows **Idle** and the dot on **Machine** turns green.

## 4. Put it on the Home Screen

With the page from step 2 open, tap **Share** → **Add to Home Screen**. If it offers **Open as
Web App**, leave that on. The icon opens FreazyKam full screen, with no address bar.

An icon made from freazykam.com can draw and export, but can't run a machine.

## Before you run a job

- **Keep the machine's own stop button within reach.** If the iPad locks, or you switch to another
  app, the link can drop. **STOP** on the iPad then does nothing.
- **Stop the iPad locking itself:** iPad **Settings** → **Display & Brightness** → **Auto-Lock** →
  **Never**. FreazyKam can't keep the screen on here.
- **Open the page before you start.** The controller won't serve it while the machine moves. A job
  running from the SD card carries on without the iPad.

## Your tools and projects

FreazyKam opened this way keeps its own tools, settings and autosave, apart from freazykam.com.
The Home Screen icon and the Safari page can each have their own too, so pick one and stay with it.

- **Tools and settings:** [move them with a settings file](move-your-settings.md).
- **Projects:** save them as files and open those here. Safari may clear what a page has stored,
  so don't rely on the autosave.

## If it doesn't work

| You see | Do this |
|---|---|
| **not opened by FreazyKam** | The controller has the old relay file. Upload the new one |
| **Open FreazyKam here** | Tap it. The address had no `#app` at the end |
| An empty page below the address bar | The iPad has no internet. FreazyKam itself comes from freazykam.com |
| Not found, or a file downloads | See [step 4 of the relay page](install-the-relay.md#4-check-it) |
| A second window opens on **Connect** | You opened freazykam.com. Use the address in step 2 |
| The Home Screen icon is a picture of the page, or opens with an address bar | Upload the new relay file, delete the icon, reload the page in Safari and add it again |

**Related:** [Connect to your machine](connect-to-your-machine.md) · [Why a relay is needed](../explanation/relay.md)
