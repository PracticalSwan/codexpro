# File checkpoints and recovery

CodexPro creates a durable `chk_*` checkpoint for successful `write`, `edit`, `apply_patch`, and `apply_change_set` mutations.

A checkpoint contains only the paths that operation intended to touch. Existing file preimages are stored as SHA-256-addressed blobs outside the workspace under `CODEXPRO_CHECKPOINT_DIR` (default `~/.codexpro/checkpoints`). Identical preimages are deduplicated.

## Restore behavior

Use the `restore_checkpoint` MCP tool with the checkpoint id returned by the original mutation. Before restoring any file, CodexPro validates all affected paths and recorded post-images under its file-write locks:

- every affected path is resolved again through `PathGuard`;
- all current post-mutation hashes/states are validated before any restoration begins;
- the same file mutation leases used by normal writes are acquired;
- an originally existing file is restored from its verified preimage blob;
- a file created by the original operation is deleted only if it still matches the recorded post-image;
- a file deleted by a patch may be recreated from its preimage only if it is still absent.

If the recorded post-image check detects a change, restore refuses before modifying any file. The subsequent restore writes are sequential, not a filesystem transaction. An I/O failure or external same-user race can interrupt recovery; inspect the operation receipt and current file state before retrying.

### Recovery example

After an authorized file mutation, retain its `operation_id` and returned `checkpoint_id`. If the operation was applied but the user requests rollback, inspect current status/diff and the receipt, then call `restore_checkpoint` with `{"checkpoint_id":"chk_ID_FROM_MUTATION"}` and the correct workspace ID. The ID is a placeholder; use the actual returned ID.

If the file has been modified since the checkpoint, do not force restoration. Inspect the intervening changes and use a new, reviewed guarded edit that preserves them. An applied transactional change set also has `revert_operation`, which accepts its `operation_id` and enforces post-operation content and file-identity preconditions, including canonical destination checks. These safeguards are not OS-level filesystem isolation. Neither operation reverses arbitrary Bash commands, remote publication or deployment.

## Scope and security boundary

Checkpoints are intentionally not repository snapshots. They never snapshot or restore the Git index, refs, ignored dependency trees, blocked paths, credentials, or unrelated files, and they never run `git reset` or `git checkout`.

Checkpoint storage relies on local same-user filesystem permissions. The store does not provide encryption or key management. Normal blocked-path checks and secret-write prevention remain authoritative before a checkpointed mutation is allowed.

The store is bounded by the configured operation receipt/file/byte ceilings and uses content-addressed preimages plus compact JSON metadata.

## Configuration

```text
CODEXPRO_CHECKPOINT_DIR=~/.codexpro/checkpoints
```

Normally the default should be kept outside project directories. Changing this setting affects new CodexPro runtimes only.
