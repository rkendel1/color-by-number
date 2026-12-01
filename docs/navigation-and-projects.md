# Slice 1B — navigation, pictures and projects

## Concepts

* **Picture** (`src/pictures`): a reusable template: geometry and palette, written in code. Six exist: cottage, botanical vase,
  sleepy cat, mountain lake, balloon village, rosette (54-99 regions, 8-16 colors; see [pictures.jpg](pictures.jpg)).
  A picture's id equals its page id and never changes.
* **Project** (`src/projects`): one person's work on one picture. A small record (`project:<id>`: picture id, favorite,
  done/total, last worked on, completed) plus the progress records Slice 1A already had (`progress:<id>`, `view:<id>`).
  The template is never written to, so two projects on one picture (two people, or one person twice) cannot disturb it.
  Today the UI keeps one project per picture; nothing in the data model requires that.

## Storage (still local IndexedDB, no server, no FeltDB)

| Key | Contents | Written by |
|---|---|---|
| `project:<id>` | `ProjectMeta` (identity, favorite, summary) | repository |
| `progress:<id>` | `SavedProgress` (fills, selection, undo/redo) | `ProgressPersistence`, on every change |
| `view:<id>` | zoom and centre | workspace, debounced and on leaving |
| `settings` | highlight / auto-advance / auto-select (shared) | `ProgressPersistence` |

No schema change: same database (`color-anything`, version 1, store `kv`). The store gained `keys(prefix)`. Library
thumbnails are drawn from geometry plus saved fills by the app's own renderer, so nothing extra is stored and they are never stale.

## Routes

Hash routes (`#/`, `#/pictures`, `#/artwork`, `#/color/<projectId>`): the back button, reload-restores-where-you-were and
offline all work with no server routing. An unknown project id returns to Home.

## Behaviors

* Home's big button: **Continue** the most recently colored unfinished picture; otherwise **Start coloring** the first picture
  not yet finished; if all are finished, it opens the picker. Opening a picture resumes its project or creates exactly one.
* Menu (workspace): New picture, Restart this picture, My artwork, Home (+ the existing toggles). Restart is a modal: says what is
  cleared (colors, undo history), that the picture stays and that it can't be undone; the safe button is first and focused;
  Escape or a tap outside cancels.
* My artwork: tabs In progress / Completed / Favorites; thumbnail, title, status, last worked; favorite; delete with confirmation.
  Pictures never colored (opened only) are not listed.

## Migration from Slice 1A

Slice 1A stored `progress:cottage-garden` and `view:cottage-garden` with no project record. On launch, if such progress exists
and no project record does, the repository creates `project:cottage-garden` (same id), so the stored progress and view are used
in place: **nothing is copied, rewritten or deleted**. It is idempotent, ignores damaged records, and is tested byte-for-byte
(unit) and in a fresh browser profile seeded with Slice 1A-shaped data (e2e).

## Data-loss and migration risks (honest list)

1. **Several tabs/windows**: not coordinated. Two tabs coloring the same project last-write-wins (each save is a full snapshot),
   and meta updates are serialised only within one tab. Single-tab use is safe.
2. **Browser storage eviction**: IndexedDB can be cleared by the browser or the user ("clear site data", private windows, iOS
   inactivity eviction). The app asks for persistent storage (`navigator.storage.persist()`), best effort; there is no export or
   backup yet, so evicted data is gone.
3. **Delete is permanent** (confirmed in the UI). It waits for in-flight saves, then removes the meta record first, then progress
   and view. A crash in between could leave orphaned `progress:`/`view:` keys (harmless, invisible); it cannot leave a project
   pointing at missing data.
4. **A project whose picture is no longer in the app** (a future version removes a starter) is listed as "Picture unavailable" and can
   only be deleted. Picture ids must therefore never be reused or removed casually.
5. **Changing a picture's geometry** in a later version would make old fills refer to different shapes. Saved fills are validated
   against region ids (unknown ids are dropped) but not against shape: treat a published picture as immutable and add a new id instead.
6. Slice 1A's single-project assumption: a Slice 1A page that was *completed* migrates as completed (Home then offers the next picture).
7. Not tested on a real iOS/Android browser: IndexedDB durability when the OS kills the tab mid-write is the same untested risk as Slice 1A.

## Evidence

`npm test` (94 tests), `npm run e2e` (Slice 1A: 26 browser checks; Slice 1B: 34), screenshots `docs/evidence/app-*.png`,
results `docs/evidence/results-app.json`.
