# Upgrading from the old VRCX_DLC

VRCX_DLC0 does not replace the old VRCX_DLC (the C#/WPF app) on the spot. The two
versions install **side by side**, you **import** your data into the new one, and only
when you are happy with it do you uninstall the old one.

> [!IMPORTANT]
> Do it in this order: **install VRCX_DLC0 → import → check → uninstall the old version.**
> Uninstalling the old version first deletes `%APPDATA%\VRCX`, which is exactly the
> folder the import reads from — there would be nothing left to import.

The same steps apply to any VRCX build that keeps its data in the default VRCX data
folder (`%APPDATA%\VRCX`), including upstream VRCX.

## Why the order matters

| Step                         | What happens to your data                                                       |
| ---------------------------- | ------------------------------------------------------------------------------- |
| 1. Install VRCX_DLC0         | Nothing is touched. The old version keeps working.                              |
| 2. Import                    | The old data is **copied** into VRCX_DLC0. The old folder is only read.         |
| 3. Check                     | Use VRCX_DLC0 for a while; the old version is still there as a fallback.        |
| 4. Uninstall the old version | `%APPDATA%\VRCX` is deleted. From here on there is no way back to the old data. |

Steps 1–3 are reversible. Step 4 is not.

## Side by side: nothing collides

|                     | Old VRCX_DLC                | VRCX_DLC0                             |
| ------------------- | --------------------------- | ------------------------------------- |
| Data folder         | `%APPDATA%\VRCX`            | `%APPDATA%\VRCX_DLC0`                 |
| Database / settings | `VRCX.sqlite3`, `VRCX.json` | `VRCX_DLC0.sqlite3`, `VRCX_DLC0.json` |
| Link protocol       | `vrcx://`                   | `vrcx-dlc0://`, `vrcx-0://`           |

Separate folders and separate protocols mean both versions can be installed — and even
running — at the same time, and a `vrcx://` link still opens the old app while a
`vrcx-dlc0://` or `vrcx-0://` link opens the new one. Installing VRCX_DLC0 never
overwrites or removes the old version.

## The import is a copy

- VRCX_DLC0 reads `%APPDATA%\VRCX\VRCX.sqlite3` and `VRCX.json`. It never writes to
  them, so the old data stays exactly as it is and the old version keeps working.
- It copies them into `%APPDATA%\VRCX_DLC0` and restarts to finish the import.
- Because the old data is untouched, you can always go back: keep using the old version,
  or import again later.

Two things to know before you import:

- **Close the old version first.** VRCX_DLC0 checks whether it is still running and asks
  you to close it (including any background process). The dialog does offer to force the
  import, but importing while the old version holds the database can fail or copy
  half-written data.
- **The import replaces VRCX_DLC0's own settings and database.** On a fresh install there
  is nothing there yet, so nothing is lost. If you have already been using VRCX_DLC0 for
  a while, back up its data folder first.

## How to import

Any of these starts the same import:

1. **First run** — when VRCX_DLC0 finds importable data, the onboarding guide shows a
   _Bring over your old VRCX data_ step. Press **Import old data**, or **Maybe later** if
   you want to decide later.
2. **Login page** — the _Migrate VRCX Data_ button under the login form.
3. **Settings → Advanced → Import & recovery → Import from VRCX**, then _Review import_.

VRCX_DLC0 restarts when the import is ready. If it cannot restart by itself, it tells you
to restart it manually.

> [!NOTE]
> The import handles old databases up to schema version 19. If the old database is newer,
> VRCX_DLC0 says the import is unavailable and leaves both versions untouched.

## Uninstall the old version — last

1. Import, and let VRCX_DLC0 restart.
2. Check your friends, feed, history and settings in VRCX_DLC0.
3. Only then uninstall the old VRCX_DLC.

If you already uninstalled the old version, the import source is gone. Restore
`%APPDATA%\VRCX` from a backup (the folder, with `VRCX.sqlite3` and `VRCX.json` in it)
and run the import again.

## After the import

The import is a one-time copy, not a sync. Anything you change in VRCX_DLC0 afterwards
stays in VRCX_DLC0, and anything the old version records afterwards stays in the old
version — which is another reason to uninstall it only after you are done with it.
