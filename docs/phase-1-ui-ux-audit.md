# Phase 1 UI and UX audit after cloud restore

This ledger records verification on the restored branch. The original cloud-only commits were not recovered. Previously synced work through `21be6e3` is intact; cloud-only behaviors must be checked against that baseline and reconstructed where missing. Historical test receipts are not release evidence for the restored branch.

| Surface | Verified on restored branch | Still to verify |
| --- | --- | --- |
| Business Workspace → Locations | At 320 px, a simulated failed equipment read stays beside the selected branch. Retry issues one branch-scoped read, keeps the branch selection, and restores keyboard focus without refetching the branch list or writing. The adjacent travel settings fixture and a real browser/API/disposable PostgreSQL branch-hours and equipment-archive scenario passed. | Device and assistive-technology checks, long paginated inventory and travel ergonomics. |
| Customer Account → Saved businesses | At 320 px, invalid list data and an unconfirmed removal lead to a read-only refresh, not an apparent empty list or a repeated write. Keyboard focus stays on refresh, and a late response from an unmounted panel is discarded. Adjacent public profile and saved-business fixtures passed. | Other account workflows, discovery and booking response recovery, and physical/assistive acceptance. A malformed waitlist response can still break the restored booking route; that independent recovery is not included here. |
| Staff Overview, Reservations, Calendar, Reception, queue and kiosks | Not retested during this Locations increment. | Check prior cloud-only outage handling, closed history, focus, responsive workflow and device acceptance. |
| Walk-in ticket status, waiting room and mobile app | Not retested during this Locations increment. | Restore missing flow-specific behavior; rerun Expo browser checks, then real device/signage checks. |
