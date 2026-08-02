
In this folder, implement modular, extendable, maintainable dashboard for a local HTML application, usable via file://

The purpose of the application is to perform help patients on HRT to simulate their blood E concentrations, and help them inform / modulate their dosage timing and amount.

A prior art exists under upstream/, which contains curve making and data.

UI:
- Three panel.
  - Top left is the simulated plant curve / blood concentration plot
    - Legends for each series
    - Shows relevant events and simulated blood concentration in pg/ml
    - mouse hover allows timewise inspection
    - optionally displaying green / red overlay zones for desired ranges
  - Bottom left is a timeline panel (similar to video editing software)
    - Selects the timespan of the top left plant curve
    - Allows multiple tracks for placing series of simulations
    - Adaptive zooming and division of blocks
    - Users can place in blocks "events":
      - Force steady state value -> sets blood concentration dynamics to be the trough point of steady state cyclic curves of a specific dose (mg) and dose interval in day
      - Force intervalled dose -> sets blood concentration dynamics to be the trough point of after N cyclic curves of a specific dose (mg) and dose interval in day
      - Injection -> imposes dose at the specified block
      - the blocks are drag moveable and clicks to the grid; the grid is adaptive, and the highest resolution would be to the hours
      - timeline can be in +X UNIT or specific time
    - Right vertical pane:
      - Adjusta all useful plotting / timeline / personal settings
      - personal calibration factor (which just linearly adjusts the blood concentration); let user specify in fraction, default to 432 / 200
      - lists of events
      - allow importing user's personal injection history logbook in csv to a specific series (see upstream/importer.js)
- UI is easy to use, simplistic
- Only use any outside frameworks / libraries if necessary; place external assets in vendor/ to allow offline usage

## Follow-up plan: timeline control toolbox

### Goal and placement

Add a compact, mode-aware toolbox between the Timeline heading and the timeline grid. It should make repeated schedule editing fast without replacing the existing click-to-open event dialog. On narrow screens it becomes a horizontally scrollable toolbar; the full property inspector remains in the existing right sidebar.

### Tools and behavior

- Provide mutually exclusive tools: Select (`V`), Injection (`I`), Steady-state seed (`S`), finite interval seed (`N`), and Pan (`H`). Select is the default; holding Space temporarily activates Pan and Escape returns to Select.
- Selecting an event-creation tool changes the cursor and makes a blank-grid click open the existing event dialog with that type and time preselected. The event is not committed until Save, preserving validation and the reset/stack choice.
- Seed tool defaults are 1 mg every 3.5 days; finite seed also defaults to 4 previous cycles. The last valid values entered for each tool become local placement preferences, while new installs and reset preferences return to those defaults.
- Add Undo/Redo buttons and `Ctrl/Cmd+Z` / `Ctrl/Cmd+Shift+Z`. Cover event add, edit, move, delete, import, track changes/reordering, and settings changes. Keep a 100-command in-memory history; clear it after project import or reset, and do not autosave the history itself.
- Add snap selection: Auto, 1 hour, 6 hours, 12 hours, 1 day, and 1 week. Auto retains the current zoom-dependent grid. Show the effective snap interval beside the control and use it consistently for clicks, drags, and keyboard movement.
- Group viewport controls beside the tools: pan backward/forward by half a window, zoom in/out, Fit all, and Go to Day 0. Keep relative/calendar label switching in Settings because it changes presentation rather than editing mode.
- When an event is selected, show a compact inspector strip with its track, type, time, dose, interval/cycle values, reset toggle, Duplicate, and Delete. Changes use the same validation and simulation update path as the modal; the modal remains available through Enter or double-click for keyboard and small-screen use.

### Constraint and target spans

- Add Constraint span (`C`) and Target span (`T`) tools. Unlike point events, these tools use click-drag to create resizable ranges on a dedicated Control track above the simulation series.
- A Constraint span defines where generated injections may occur, the target series/ester, per-injection minimum and maximum dose, minimum and maximum injection count, minimum spacing, and the permitted time snap. Defaults remain 1 mg and 3.5 days only for form convenience; no constraint is active until the user explicitly saves it.
- A Target span defines a required concentration band in pg/mL over its start/end range. Multiple target spans may express different desired bands at different times. Targets are soft scoring terms by default and can be marked hard, in which case candidates that leave the band are rejected.
- Selecting any span opens the sidebar inspector for numeric editing, enable/disable, duplicate, and delete. Dragging its body moves the entire span; dragging either edge resizes it using the active snap interval. Constraint and target spans are saved and exported with the project.

### Candidate regimen solver

- Add a Solve button that remains disabled until at least one enabled constraint and target span exist. It opens a review sheet with two explicit modes:
  - Steady state enumerates repeated regimens across the allowed dose range and intervals in 0.5-day increments. Dose resolution defaults to 0.05 mg and is user-editable. It evaluates one converged cycle against all target spans.
  - Finite schedule searches 1 through the configured maximum injection count inside the allowed spans. Start from evenly spaced and boundary-aligned schedules, then use deterministic beam search with coordinate refinement of time and dose at the selected snap/dose resolution. Cap work at 50,000 evaluated schedules by default, expose the cap, show progress, and allow cancellation.
- Score each candidate using a user-visible weighted cost: normalized time-integrated undershoot, overshoot, total dose, injection count, and concentration variability. Supply Balanced, Stay in range, Fewer injections, and Lower total dose presets; expanding Advanced reveals the five numeric nonnegative weights. Hard constraint violations always reject a candidate regardless of weights.
- Use the current ester model, calibration factor, project epoch, and existing non-reset events when evaluating candidates. Sample target spans at least hourly or at 200 evenly distributed points for long spans. Run search in small asynchronous chunks so rendering and Cancel remain responsive under `file://`; do not depend on Web Workers or a server.
- Present the five lowest-cost distinct candidates with dose/timing summary, predicted min/max/mean concentration, target time-in-range, total dose, injection count, cost breakdown, and a temporary plot overlay. Applying a candidate creates or replaces only the generated events identified in the preview and is one atomic Undo command. Closing the sheet makes no project change.
- Label all results “candidate simulation,” show the model/calibration inputs used, require an explicit Apply action, and retain the educational-use warning. Do not choose a candidate automatically or describe one as a recommended medical dose.

### Architecture and persistence

- Add a dedicated `IET.toolbox` controller that owns active tool, temporary Pan state, snap override, placement defaults, keyboard shortcuts, and command history. Timeline continues to own coordinate conversion and dragging; app state remains the single source of project truth.
- Route every mutation through command objects containing `apply` and `revert`, then perform one render/autosave after a command. Imported rows should be one atomic command so one Undo removes the entire import.
- Store ephemeral toolbox preferences under a separate versioned `injectable-estradiol-tools.preferences.v1` localStorage key; do not export tool mode, selection, or undo history. Add persisted control/target spans and solver settings in project schema v2, with a deterministic v1-to-v2 import migration that supplies empty controls and preserves all existing tracks/events.
- Reuse the existing HTML/CSS/JavaScript stack and event dialog. No external library or vendor asset is required.

### Verification and acceptance

- Unit-test tool shortcut resolution, temporary Pan, adaptive/manual snapping, preference fallback, command apply/revert, history cap, redo invalidation, and atomic import undo.
- Unit-test span move/resize validation, schema migration, hard-constraint rejection, cost component calculations, steady-state grid enumeration at 0.5-day resolution, deterministic finite-search results, evaluation caps/cancellation, calibration use, and atomic candidate application.
- Extend the file:// browser harness to create all three event types through toolbox modes, drag with every snap option, undo/redo each mutation class, duplicate and delete from the inspector, and verify controls update the plot immediately.
- Extend the harness to create constraint/target spans, solve both modes, inspect candidate overlays, cancel an in-progress search, and apply/undo a candidate without changing unrelated events.
- Verify focus order, pressed-state announcements, shortcut suppression while typing in form fields, touch scrolling on the mobile toolbar, and no network requests or console errors in Chrome and Firefox.
