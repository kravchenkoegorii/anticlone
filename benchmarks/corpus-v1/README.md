# Synthetic corpus v1

This corpus is purpose-built for the dissertation benchmark and contains no real student work.
Each assignment has two independently authored synthetic base solutions. They solve the same
prompt but use distinct naming, decomposition, and control flow, making them hard negatives.
Controlled positive examples are derived only from the same base solution.

`manifest.json` is the source of truth for assignment prompts, split ownership, base identities,
mutation families, and deterministic seeds. A base identity and every one of its derivatives must
stay in one split. Validation is the only split allowed for parameter calibration; test is frozen.

Run `pnpm corpus:generate` to materialize deterministic mutation metadata under
`benchmarks/generated/`. The generated directory is intentionally ignored: it can be recreated
from this manifest, the current Git revision, and the seed. Results must record the manifest hash,
Git revision, algorithm versions, parameters, seed, and hardware profile.
