# Phase 1: verify and recover a differential Git bundle

A source-code bundle carries committed Git history. It is not a backup
of untracked work, databases, or deployment state. This checklist keeps
the live working branch untouched during verification and does not
authorize publishing, deployment, or updating another computer.

## Handoff receipt

Record the approved private artifact reference, byte count and SHA-256;
the **full** prerequisite and expected tip commits; the advertised full
ref name; and the focused checks actually passed on that tip. Keep the
receipt with the artifact reference, not in public project history.
Review the committed scope before export; do not include local data or
secrets. A hash match checks the artifact against a trusted receipt; it
does not by itself prove the source or readiness.

## Isolated verification

Use the read-only preflight for a differential bundle whose receipt
advertises one branch and one prerequisite. Supply the copied bundle,
the disposable verification clone containing the base, and receipt values:

```sh
python scripts/check-source-bundle.py "$bundle" --verification-repo "$clone" \
  --bytes "$bytes" --sha256 "$sha256" --ref "$branch_ref" --tip "$tip" --prerequisite "$base_commit"
```

This checks only the local file's size, digest, advertised branch and
tip and declared prerequisite, and Git's verification against the supplied
clone. A pass does
not import anything or verify post-import ancestry, contents, or tests.

- Copy the artifact into a disposable local verification workspace.
  Compare its byte count and SHA-256 with the trusted receipt. Compare
  `git bundle list-heads <bundle>` with the expected ref and full tip.
  If any value is absent or differs, stop before importing.
- In a separate verification clone containing the prerequisite, run
  `git bundle verify <bundle>`. If prerequisites are missing, stop; do
  not assume the available remote head is equivalent. Fetch only the
  advertised ref **from the local bundle file** into a new,
  unused verification ref, not into a working branch.
- Resolve the imported ref to the exact expected full commit and use
  `git merge-base --is-ancestor` to verify the recorded prerequisite is
  its ancestor. Review the commit range, diff, and status; rerun the
  agreed checks against the isolated imported tip. Verification
  errors, a divergent base, or unrelated changes leave the original
  checkout untouched.

## Decide before integration

Compare the verified tip with the intended destination. If the
destination is an ancestor, it can be considered for an authorized
fast-forward after recording local changes and protecting any untracked
files. If the imported tip is an ancestor, the destination is already
at or ahead of the recovered work; do not reset it backward. If neither
is an ancestor, preserve both histories and review reconciliation in
isolation. Record the only verified outcome (artifact received, import
verified, checks passed, or explicitly integrated) without treating
one step as proof of the next.

The offline fixture suite (`python scripts/test-check-source-bundle.py`)
also exercises what happens after verification in throwaway repositories.
It imports a fixture from a local bundle into a temporary ref, leaves the
current branch untouched until a fast-forward is explicitly requested,
and checks exact resulting commits and restored content. An unrelated
untracked file survives the valid fast-forward; a divergent local
commit refuses it while both tips and the local working tree remain
intact. These tests do not touch a project checkout or prove a database
restore.
