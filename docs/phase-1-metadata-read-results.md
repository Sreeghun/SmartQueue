# WINTERFELL metadata-read candidate: measured results

Decision: leave the candidate unmerged. All median run-level p95s worsened while paired results were mixed. No repeatable end-to-end improvement was established.

Baseline: 61bb297cd6c962a98bc26cd989e507035cf765db. Candidate: supplied patch applied only in a detached worktree.
Benchmark SHA-256: f17055774a8f0c018f349089b9c72250ecdcfaab3f993d3dbaa2ab544b899514

Fresh database cloned from the same migrated schema for each run; fresh loopback API; same script for A and B; AB/BA/AB/BA/AB per workload. PostgreSQL client sessions pinned to UTC for both variants.

Correctness: 27 focused PostgreSQL tests passed. Baseline negative check failed as expected with 7 SELECTs; the candidate passed the <=5 SELECT check and response comparisons. Ruff, mypy, migration drift and script syntax passed. The first run with machine-default DB timezone produced 3 equality failures (catalog and two offer tests); rerunning under UTC passed without changing the patch or tests. Full suite not run for the unmerged candidate.

All 20 runs had zero unexpected HTTP responses. Each independent database check found 20 new self-bookings, 20 distinct tenant/token combinations and 20 confirmed bookings.

## Original mixed workload

|Pair|Version|Combined p50/p95 ms|Catalog p50/p95 ms|Staff p50/p95 ms|Booking p50/p95 ms|
|---|---|---:|---:|---:|---:|
|1|A|392.7 / 603.6|343.7 / 563.8|401.8 / 614.5|792.8 / 883.0|
|1|B|386.6 / 581.0|326.5 / 542.3|393.8 / 591.7|765.3 / 880.6|
|2|B|476.0 / 731.8|392.7 / 675.3|483.0 / 770.1|971.1 / 1090.7|
|2|A|405.6 / 598.6|352.0 / 568.8|415.4 / 610.2|810.0 / 904.0|
|3|A|404.5 / 625.7|392.0 / 587.4|404.5 / 641.3|815.7 / 904.2|
|3|B|409.8 / 602.4|337.9 / 569.9|411.7 / 621.3|796.0 / 883.8|
|4|B|590.7 / 945.1|514.0 / 886.6|601.6 / 971.7|1212.5 / 1366.3|
|4|A|516.1 / 792.8|434.9 / 738.1|532.4 / 816.6|1035.4 / 1167.5|
|5|A|493.6 / 764.3|431.0 / 718.5|506.4 / 771.2|967.1 / 1082.2|
|5|B|465.0 / 710.8|414.0 / 664.1|471.6 / 720.9|930.5 / 1053.5|

Median run-level p95 and ranges, baseline to candidate:

- Combined reads: 625.7 (598.6-792.8) to 710.8 (581.0-945.1) ms. Paired deltas (B minus A): -22.6, +133.2, -23.3, +152.3, -53.5 ms.
- Catalog: 587.4 (563.8-738.1) to 664.1 (542.3-886.6) ms. Paired deltas (B minus A): -21.5, +106.5, -17.5, +148.5, -54.4 ms.
- Staff queue: 641.3 (610.2-816.6) to 720.9 (591.7-971.7) ms. Paired deltas (B minus A): -22.8, +159.9, -20.0, +155.1, -50.3 ms.
- Bookings: 904.2 (883.0-1167.5) to 1053.5 (880.6-1366.3) ms. Paired deltas (B minus A): -2.4, +186.7, -20.4, +198.8, -28.7 ms.

## Populated upcoming boards

|Pair|Version|Combined p50/p95 ms|Catalog p50/p95 ms|Staff p50/p95 ms|Booking p50/p95 ms|
|---|---|---:|---:|---:|---:|
|1|A|564.5 / 858.8|433.9 / 775.5|583.8 / 876.2|1088.9 / 1220.2|
|1|B|517.3 / 785.9|408.1 / 712.3|540.0 / 806.2|989.4 / 1098.3|
|2|B|494.9 / 821.5|400.3 / 745.0|520.6 / 859.1|1087.2 / 1227.2|
|2|A|516.0 / 765.2|385.3 / 698.0|521.1 / 779.9|968.6 / 1080.5|
|3|A|478.7 / 734.8|378.0 / 666.1|489.6 / 775.4|921.1 / 1021.8|
|3|B|441.2 / 687.5|341.0 / 618.3|461.6 / 709.5|963.1 / 1096.9|
|4|B|440.8 / 651.2|329.4 / 589.5|442.7 / 682.5|844.4 / 946.9|
|4|A|466.5 / 725.5|383.2 / 656.6|476.4 / 753.4|930.3 / 1035.5|
|5|A|553.6 / 912.3|443.3 / 803.7|598.9 / 933.9|1142.7 / 1281.2|
|5|B|510.8 / 790.4|412.1 / 711.4|523.2 / 832.8|1053.8 / 1168.6|

Median run-level p95 and ranges, baseline to candidate:

- Combined reads: 765.2 (725.5-912.3) to 785.9 (651.2-821.5) ms. Paired deltas (B minus A): -72.9, +56.3, -47.3, -74.3, -121.9 ms.
- Catalog: 698.0 (656.6-803.7) to 711.4 (589.5-745.0) ms. Paired deltas (B minus A): -63.2, +47.0, -47.8, -67.1, -92.3 ms.
- Staff queue: 779.9 (753.4-933.9) to 806.2 (682.5-859.1) ms. Paired deltas (B minus A): -70.0, +79.2, -65.9, -70.9, -101.1 ms.
- Bookings: 1080.5 (1021.8-1281.2) to 1098.3 (946.9-1227.2) ms. Paired deltas (B minus A): -121.9, +146.7, +75.1, -88.6, -112.6 ms.
