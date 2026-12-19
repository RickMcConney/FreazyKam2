# Redesign: what the design shows that the app does not do yet

The UI follows the FigCraft file "FreazyKam redesign" (frames 01–05). The redesign
changed the UI only: G-code, the project format and the machine commands are as they
were. Where a frame shows something the app cannot do yet, no button was added for it
(a control that does nothing is worse than none). This list says what is still open.
`TODO(redesign)` in the code marks the place where each one would go.

## Chosen to do later

| What | Design | Where it would go |
|---|---|---|
| **Simulate op**: simulate one operation alone | 01 Design, inspector footer | `src/design/OpReadouts.tsx` |
| **Feeds per operation**: override the tool's feeds on one toolpath | 01 Design, inspector "Feeds & speeds" | `src/design/OpReadouts.tsx` |
| **Dry run**: run the job above the stock | 04 Machine, Job card beside Pause | `src/panels/SdCardPanel.tsx` |
| **Jogging with keys** (arrows XY, Page Up/Down Z, Esc = feed hold) | 04 Machine, status bar hint and STOP subtitle | `src/panels/MachineControlPanel.tsx` |
| **Docs and help texts** for the new screens | all | `docs/`, `src/help/` |

## In the design, not decided yet

| What | Design | Notes |
|---|---|---|
| **Bed to scale**: the whole table, with the stock where it lies on it | 04 Machine, Bed card ("610 × 1220 mm") | Needs the machine's travel and homing corner (FluidNC `$/axes/…`), which the app does not read: a new machine command. The Bed card shows the stock map, as before, with the stock size. `src/panels/MachineControlPanel.tsx` |
| Shift-click on the bed keeps Z | 04 Machine, Bed card header | Goes with bed to scale. |
| "probed 1 min ago" under Z zero | 04 Machine, Job checklist | Needs the time of the last probe kept. `src/panels/SdCardPanel.tsx` |
| Buffer count beside Wi-Fi | 04 Machine, connection card | The controller's planner buffer (`Bf:` in the status report) is not parsed. |
| Shortcut **H**: hide the selected operation | 02 Toolpaths | |
| Shortcuts **← / →**: step through the program | 02 Toolpaths, 03 Simulate | |
| **⌘K**: command palette / search | 05 Tool library search field | |
| "Alt shows gaps" | 01 Design, status bar hint | Showing the distance to neighbours while Alt is held. |
| Centre of the jog pad as "Zero" | 04 Machine | The centre stays the jog cancel; Zero X/Y/Z are on the axis cards and Zero all under Homing. |

## Deliberately different from the design

- **Feed and spindle** on the Machine screen: the bar is an indicator of the value the
  controller reports, not a slider; −10 / −1 / Reset / +1 / +10 set it.
- **3D background** in dark mode is slate (`#334155`), not the frame's near-black, so the
  dark tool holder and walnut stock stay visible.
- **STOP** has no "Feed hold · Esc" line: Esc is not bound yet (see jogging with keys).
