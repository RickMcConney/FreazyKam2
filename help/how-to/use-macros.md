# Save G-code as a macro

Keep commands you use often one click away.

1. In the **Machine** step, under **Macros** at the bottom left, click **Add**.
2. Type a name.
3. Type the G-code, one command per line.
4. Save.

Click the macro to send it. Hover for **Edit** or **Delete**.

## Share macros

Beside **Add**, the export button saves your macros as a `.fkset` file. The import button adds
the macros in a file beside yours, after showing the G-code of each. Read it first: a
macro written for another machine can move yours somewhere you don't expect. Importing sends nothing.

## Limits

Macros can't run during a job. STOP or a lost connection ends a macro.

**Related:** [Console commands](../reference/machine-tab.md#console-commands)
