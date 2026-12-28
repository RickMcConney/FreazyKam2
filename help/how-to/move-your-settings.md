# Move your settings to another computer

Your machines, tools, post-processors and form defaults live in your browser. Save
them to a file to move or back them up.

## Save

1. Open **Workshop → Machine profile**.
2. Under **Settings File**, click **Export**.

You get a `.fkset` file.

## Load

1. On the other computer, open **Workshop → Machine profile**, then **Settings File → Import…**.
2. Tick the parts you want.
3. **Machines** adds the file's machines beside yours. **Machine in use** overwrites the one you
   are using.
4. For your own backup, tick **stock defaults**, **form values**, **Machine tab**
   and **interface** too. Leave them unticked for someone else's file.
5. To avoid duplicate tools, set **Tools** to **Replace**.
6. Click **Import**.

Click **Export a backup** first if offered. Settings can't be undone.

## Share your machine profile

**Settings File → Export machine only…** saves the machine in use alone, with its spindle and
post-processor if they are your own. Someone else loads it with **Import…**, leaves the ticks as
they are, and finds it in their list of machines. Your tools, the controller's address and the
probe settings are not in it.

## Reset the machine settings

**Machine profile → Settings File → Restore default machine settings…** puts machine limits and feeds back. Your tools
and stock stay.

**Related:** [File formats](../reference/file-formats.md)
