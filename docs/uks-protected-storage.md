# Protecting the Warren pilot files

Use an encrypted directory for work on Linux and encrypt each backup **before it leaves Linux**. No provider disk query or FileVault inspection is required. These controls protect stored files. They depend on a trusted host, a single operator and no concurrent changes while mounted. They cannot protect an unlocked mount from processes running as its owner.

The [pilot procedure](uks-readiness.md#profile-and-kit) still requires confirmed inputs, independent recovery access, time and spending limits, and separate approval for a transfer, provisioning, real jobs or teardown. Stop on missing evidence. The Warren CLI validates the profile and kit, but it cannot attest the mount or key custody.

## Open a private working directory

Use a supported [gocryptfs](https://nuetzlich.net/gocryptfs/quickstart/) installation with FUSE on Linux. Use a dedicated Bash session with `set -euo pipefail`, `umask 077`, tracing and debug output off. The commands exit that session on failure. Use an operator-only session without recording. Disable core dumps and keep editor swap, history, caches and temporary copies containing private data off unprotected storage. Stop if this isolation cannot be maintained.

1. Choose a new absolute canonical `root` outside every checkout under a trusted private parent. Create it and two empty children, `cipher="$root/cipher"` and `clear="$root/clear"`, owned by the operator with mode 0700. Keep the backing directory and mount point separate. Never initialize over an existing store.
2. Initialize once with `gocryptfs -quiet -nosyslog -init "$cipher"` using its private prompt. Keep the unlock secret and recovery material in the operator's credential manager, separate from the data. Protect the configuration. Retain the SHA-256 of the original `gocryptfs.conf` and canonical paths in an independent trusted record. Never print key material to a log or put it in an argument.
3. Mount with `gocryptfs -quiet -nosyslog "$cipher" "$clear"`. Use the default private mount and source name. Do not enable sharing, plaintext names or a nonempty mount. Load the known paths and 64-character lowercase `expected_config` digest from the trusted record. Never derive the expected value from the store being checked.
4. Define this check in the same Bash session. Run `require_pilot_mount || exit 1` before **each** private read, write or pilot command, including draft creation, and after remounting. On failure stop, leaving the underlying directory untouched. Do not create fallback directories. A configuration change requires independent verification before updating the trusted record.

```bash
require_pilot_mount() {
    local d options
    for d in "$root" "$cipher" "$clear"; do
        [[ -d "$d" && "$(realpath -e -- "$d")" == "$d" ]] || return 1
        [[ "$(stat -c '%u:%a' -- "$d")" == "$UID:700" ]] || return 1
    done
    [[ "$(findmnt -n -o FSTYPE -M "$clear")" == fuse.gocryptfs ]] || return 1
    [[ "$(findmnt -n -o SOURCE -M "$clear")" == "$cipher" ]] || return 1
    options=$(findmnt -n -o OPTIONS -M "$clear") || return 1
    [[ ",$options," != *,allow_other,* && ",$options," != *,allow_root,* ]] || return 1
    [[ "$expected_config" =~ ^[0-9a-f]{64}$ ]] || return 1
    [[ -f "$cipher/gocryptfs.conf" && ! -L "$cipher/gocryptfs.conf" ]] || return 1
    [[ "$(sha256sum < "$cipher/gocryptfs.conf" | cut -d' ' -f1)" == "$expected_config" ]] || return 1
}
```

Keep the original provisional draft out of service. Re-create confirmed inputs inside the verified mount. Use fresh paths with owner-only directories (0700) and single-link regular files (0600). Reject symlinks, unexpected nested mounts and paths resolving outside the mount. Keep the profile, kit, secrets, temporary renders, plans and state in separate children. Use one exclusive writer for the full session. On completion close files, stop the writer, leave the mount and run `fusermount3 -u "$clear"`. Confirm it is unmounted. Never force or detach a busy mount.

## Encrypt a backup at the source

Use [age](https://github.com/FiloSottile/age) with a dedicated recipient. The recovery owner keeps the private identity independently recoverable away from the source and backup. Provide Linux only the public recipient file. Verify it contains exactly the approved native age recipient. Keep its verified SHA-256 separately as `expected_recipient`. Use the path `recipient_file` for that file. Authenticate the recipient with the owner before first use and after rotation.

For a rehearsal put only synthetic regular files in a fresh `$clear/snapshot`. For a later approved backup pause writers and reconcile work. Stage an explicit inventory of inputs, state, resource IDs, versions and checksums in that directory. Include a consistent PostgreSQL dump and Warren data capture when applicable. Record recovery references for credentials separately. Exclude raw secrets, recovery keys, links, special files, nested mounts and unrelated files. Treat state and dumps as sensitive. Verify inventory and readability before packing. Never archive the entire mount.

```bash
require_pilot_mount || exit 1
[[ "$expected_recipient" =~ ^[0-9a-f]{64}$ ]] || exit 1
[[ "$(sha256sum < "$recipient_file" | cut -d' ' -f1)" == "$expected_recipient" ]] || exit 1
out=$(mktemp -d "$clear/archive.XXXXXXXX")
tar -C "$clear/snapshot" -cf - . | age -R "$recipient_file" -o "$out/pending.age" || exit 1
mv "$out/pending.age" "$out/backup.age" || exit 1
sha256sum < "$out/backup.age" | cut -d' ' -f1 > "$out/checksum" || exit 1
```

A failed pipeline can leave an encrypted fragment. Quarantine the failed attempt. Only a successful run with the complete checksum can be considered for transfer. Keep the checksum and inventory bound to the revision and snapshot time through an authenticated independent record. After separate approval send only `backup.age` to the designated private off-host location. Never send the plaintext snapshot, unlock secret or recovery identity with it.

## Check recovery before extraction

Use an isolated recovery environment with dispatch, callbacks and delivery disabled. Keep scratch space in a verified private encrypted directory, including on a Mac. Confirm ownership, available space for archive, staging and restored files, independent key access and an empty destination. Set `recovery_root` there, `archive` to the received file and `identity_file` to the recovery owner's protected identity path. Obtain `expected_archive` from the independent record. Run with the same restrictive Bash settings and `shasum` available.

```bash
[[ "$expected_archive" =~ ^[0-9a-f]{64}$ ]] || exit 1
[[ "$(shasum -a 256 < "$archive" | cut -d' ' -f1)" == "$expected_archive" ]] || exit 1
stage=$(mktemp -d "$recovery_root/verify.XXXXXXXX")
age -d -i "$identity_file" -o "$stage/verified.tar" "$archive" || exit 1
tar -tvf "$stage/verified.tar" > "$stage/contents" || exit 1
```

Decryption can leave partial output on failure. Never pipe it directly into extraction. Stop on failure and keep failed output isolated. Compare the complete listing against the approved inventory and inspect member types. Reject unexpected names, absolute paths, parent traversal, links, duplicates and special files. Only then extract the verified archive as an unprivileged user in a new empty directory under `$stage`. Check every file against trusted checksums, account for missing and extra files and record elapsed recovery time. Preserve originals. Follow the [recovery checklist](uks-rehearsal.md#recovery-and-separately-authorized-teardown) for real data.

## Evidence for the operator

- With disposable test data, attempt a guarded marker write with no mount and again with a second encrypted store at the same mount point. Both must fail without a marker. Check a different configuration at the same source path too. The intended store must permit staging and return identical files after remount.
- Confirm a recipient mismatch prevents archive creation. A wrong identity and a truncated archive must fail before extraction. Recover the intact archive and compare its contents byte for byte.
- Before a go, repeat with harmless data through the actual approved backup and isolated recovery path. Verify the destination, key custody, checksums, time and cleanup reserve privately. A local round trip cannot confirm off-host recovery. Report only redacted outcomes. Do not transfer even test data without authorization.
