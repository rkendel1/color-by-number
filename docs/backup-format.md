# Color Anything backup format (version 1)

A backup is how a person takes their artwork with them. It is an **external contract**, independent of how the app stores
data (IndexedDB keys can change; this must not). Written by `src/backup/export.ts`, read by `src/backup/restore.ts`.

## Container

A standard **ZIP** file (stored, uncompressed, UTF-8 names, fixed timestamps, so the same data gives the same bytes). Open it
with any unzip tool: that is the "independently inspectable" guarantee, and it is tested with the system `unzip -t`. The
reader also accepts deflate-compressed entries (a re-zipped archive still restores). Files are named
`Color-Anything-backup-YYYY-MM-DD.zip` (library) or `Color-Anything-<picture>-YYYY-MM-DD.zip` (one project); `.zip` so phones'
file apps recognise it.

```
manifest.json
projects/<projectId>/project.json
pictures/<pictureId>/picture.json      (user-made pictures only)
pictures/<pictureId>/geometry.bin      (region polygons, "CAG1")
pictures/<pictureId>/regionmap.bin     (region id per working pixel, "CAM1")
pictures/<pictureId>/source.jpg|png|webp   (the original photo, if kept)
```

Built-in pictures are **not** duplicated: they are referenced by id, version and a definition fingerprint.

## manifest.json

| Field | Meaning |
|---|---|
| `format` | `"color-anything.backup"` |
| `formatVersion` | version this file was written as (currently **1**) |
| `minReaderVersion` | the oldest reader that can understand it |
| `kind` | `"project"` or `"library"` |
| `createdAt` | ISO timestamp (the only non-deterministic field) |
| `app` | `{ name, dataVersion }`: the logical data model that produced it |
| `counts` | `{ projects, pictures }` |
| `pictures[]` | `{ id, kind: "builtin" \| "user", version, definition, path? }` |
| `projects[]` | `{ id, pictureId, path }` |
| `files[]` | **every other file**: `{ path, size, sha256 }` |

`definition` = SHA-256 of the picture's canonical definition (size, palette, region ids/colors, geometry to 1/100 unit).
All JSON is canonical (sorted keys, 2-space indent) so it is stable and diffable. Check any file yourself:
`unzip -p backup.zip projects/<id>/project.json | shasum -a 256`.

## project.json (`color-anything.project/1`)

`id`, `pictureId`, `createdAt`, `updatedAt`, `favorite`, `completedAt`, `progress` (`filled`, `selectedColorId`, `undo`,
`redo`, `completedAt`) and `view` (`zoom`, `cx`, `cy`, or `null`). It is the project, not the picture: the template is only
referenced. (This separation is what will let two people hold separate projects on one picture, or share one.)

## picture.json (`color-anything.picture/1`)

`id`, `title`, `subject`, `createdAt`, `conversion` (the conversion document exactly as the engine produced it, see
[conversion/README.md](conversion/README.md)) and `assets` (paths of the geometry, region map and optional original photo).

## Reading: what is validated before anything is touched

1. The file is a ZIP (structure, CRC of every entry, safe paths, size limits, no encryption/ZIP64/multi-disk).
2. `manifest.json` exists, has the right `format`, and a version this build can read (see below).
3. **Every file in the manifest exists with the right size and SHA-256, and there are no unlisted files.**
4. Project and picture records have the right shape; identifiers match `[A-Za-z0-9_-]{1,80}`; no duplicates; every project's
   picture is in the backup.
5. A user picture is rebuilt from its own assets and must reproduce its recorded definition.
6. (Per project, against this device) a built-in picture must exist with the same version and fingerprint, and the progress must
   fit the picture (region ids in range, undo ⊆ filled, selected color in palette, completion consistent). A project that fails
   is **blocked individually**; the rest of the backup still restores.

Failures are plain sentences ("`pictures/mine-1/geometry.bin` does not match its checksum", "This backup file looks incomplete…").

## Restoring: nothing is overwritten silently

The preview lists every project with what is on the device: *new*, *identical* or *different*. Defaults: restore what is new;
**skip** what is identical; make a **copy** of what differs. Replace is offered only with an explicit confirmation.

* **Copy** uses a deterministic id derived from the backup's checksum and the original id, so retrying never creates a second copy,
  and a copy that was colored afterwards is never overwritten.
* **A different picture with the same id** is added under a derived id (pictures are immutable templates), never overwritten, and the
  restored project points at it.
* The device is **re-checked at commit time**; if it changed since the preview, nothing is written and the person is asked to review.
* All writes are applied as **one IndexedDB transaction** (all or nothing). Tested: with a store that fails the batch, the device is
  unchanged and only one batch call is made; in real Chrome, a batch containing an unstorable value rolls back everything queued
  with it. What this does *not* prove: behaviour if the OS kills the browser during the transaction commit (IndexedDB's own guarantee).

## Compatibility and migration strategy

* `formatVersion` only increases when old readers could misread a file. **Additive** changes (new optional manifest/record fields)
  keep the version and old readers ignore unknown fields (tested).
* **Breaking** changes bump `formatVersion` *and* set `minReaderVersion`. A reader older than that refuses the file with
  "made by a newer version of Color Anything… Update the app and try again. Nothing was changed." (tested).
* A newer app reads every older version: `MAX_READABLE_VERSION` only ever grows, and per-version readers stay. When version 2 exists,
  `readBackup` upgrades a version-1 archive in memory to the current internal shape before planning; restoring never writes the
  old shape. Old backups are never rewritten.
* Built-in picture versions: a starter picture's geometry must never change in place. Change it and you must add a new picture
  id (or bump `version` and keep the old definition available); otherwise old backups are correctly reported as "a different
  version of that picture" for those projects.

## Limits and known limitations

* The whole archive is held in memory (limits: 1 GB total, 300 MB per file, 20,000 files). A 250-project / 12-picture library is
  1.9 MB and exports/restores in ~50 ms here; photo-heavy libraries are bounded by the original photos stored.
* **Backups are not encrypted.** They contain the original photos of user-made pictures. Treat the file like the photos themselves.
* There is no automatic or scheduled backup and no reminder; the app cannot prevent browser storage eviction. Backup is the
  recovery path, not a guarantee.
* Saving the file uses a normal browser download (plus the system share sheet where the browser offers one); opening uses a plain file
  input, which works on mobile browsers. How each phone's Files app and share sheet behave is **not tested on a real device**.
* A built-in picture fingerprint rounds geometry to 1/100 unit; a different JavaScript engine computing trigonometry differently
  in the last bit could in principle move a coordinate across a rounding boundary. Verified identical Node↔Chrome only.
* Two tabs restoring or coloring at once are not coordinated (same as before).
* PNG export (`Save image`) is separate and is **not** a backup: it renders the picture from its data at 2400 px wide and cannot be restored.
