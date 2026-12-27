# Move your settings to another computer

Your machine settings, tools, post-processors and form defaults live in your browser. Save
them to a file to move or back them up.

## Save

1. Open **Workshop → Machine profile**.
2. Under **Settings File**, click **Export**.

You get a `.fkset` file.

## Load

1. On the other computer, open **Workshop → Machine profile**, then **Settings File → Import…**.
2. Tick the parts you want.
3. For your own backup, tick **Machine**, **stock defaults**, **form values**, **Machine tab**
   and **interface** too. Leave them unticked for someone else's file.
4. To avoid duplicate tools, set **Tools** to **Replace**.
5. Click **Import**.

Click **Export a backup** first if offered. Settings can't be undone.

## Share your machine profile

**Settings File → Export machine only…** saves the machine profile alone, with its spindle if you
added that yourself. Someone with the same machine loads it with **Import…** and ticks
**Spindle library** and **Machine**. Your tools and the controller's address are not in it.

## Reset the machine settings

**Machine profile → Settings File → Restore default machine settings…** puts machine limits and feeds back. Your tools
and stock stay.

**Related:** [File formats](../reference/file-formats.md)
