# Two-grid rotor mountpoint demo

This fixture contains exactly two physical grids and four blocks:

- Base grid: one LargeBlockArmorBlock and one LargeStator.
- Rotor-head grid: one LargeRotor and one LargeBlockArmorBlock at cell `(0, 1, 0)`, above the rotor head.
- One vertical rotor joint with `DummyDisplacement=0.05`, zero target speed, `RotorLock=false`, and limits `-180°..180°`.

Run `node fixtures/rotor-pair-4block/generate.mjs` from the project root to regenerate `bp.sbc`, the editable `.sede.json`, and `validation.json`. The generator uses SEDE's own blueprint exporter, checks the mechanical endpoint IDs and rotor settings, then imports the SBC through SEDE and verifies the assembly round trip.

The mount-face arrangement matches the installed vanilla definitions inspected for this project: the LargeStator has side/bottom mount points, while the LargeRotor has a Top mount point. The fixture has been checked offline and in SEDE's preview. Space Engineers reached the main menu, but menu input could not be activated; no world was created and the fixture was not loaded. **In-game compatibility remains unverified.**
