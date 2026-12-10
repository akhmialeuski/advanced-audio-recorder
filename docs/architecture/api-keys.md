# API keys and the keychain

[Architecture](../architecture.md) › API keys and the keychain

Provider keys live in Obsidian's keychain (`app.secretStorage`, **Settings > Keychain**), not in `data.json`. Each account stores only the ID of its secret, in a field such as `whisperApiKeySecret`. The keychain keeps a secret on the device it was entered on, encrypted with the OS store through Electron's `safeStorage` where available, and exists on mobile too. On desktop it is also scoped to the vault (stored under the vault's `localStorage` key `<app id>-secrets-encrypted`), so a key added in one vault is not offered in another.

## Reading a key

Readers still read the account's key field, such as `whisperApiKey`. `src/settings/apiKeySecrets.ts` resolves it from the keychain when settings load, before every save, and whenever the keychain announces a change, so an edit or deletion on the **Keychain** page reaches the next run without a save. A linked ID with no secret resolves to no key: the engine reads **No key** and a run stops with the usual message. The key field is serialized only for an account that links no secret. A move that is not confirmed yet keeps its key in an entry of its own (below), never in that field, because another device resolves the field from its own keychain, which may hold a different secret under the same ID.

## Migrating keys out of `data.json`

The first load moves plain-text keys from an earlier version. For each account with a key and no ID it uses a readable ID such as `openai-api-key`, or `advanced-audio-recorder-openai-api-key` (then `-2`, `-3`) when the first is taken, reusing the first one that already holds the same key. Only these IDs are read, because reading a secret marks it used on the **Keychain** page and other IDs belong to the user or other plugins. A stored secret is never overwritten.

The plain-text copy is removed only after a **later start on the device that wrote the secret** shows the keychain kept it. `setSecret()` keeps the value in memory and writes to disk without waiting, and the desktop store swallows a failed write, so a read right after cannot tell kept from lost; Obsidian loads the keychain before any plugin, so a later start can. The two phases are joined by `unconfirmedApiKeySecrets` in `data.json`: each entry holds the secret ID, the key and a device token, created once and kept per device and vault through `app.loadLocalStorage()` (the same scope as the desktop keychain).

- The first load stores the secret, links the account, adds the entry, writes `data.json` at once and shows one notice.
- A later load by a new plugin instance on the entry's device that finds the secret removes the entry; the following write removes the key from `data.json` and the backup. If the secret is missing there, it is stored again from the entry.
- A load on another device leaves the entry alone and stores nothing: a secret under the same ID there is that device's own.
- A repeated load in the same instance (after a synced `data.json` arrives) confirms nothing, because the keychain still answers from memory.
- Deleting this device's secret on the **Keychain** page before confirmation drops its entry and writes `data.json` at once; otherwise the next start would take the deletion for a lost write and store the key again.

A key the keychain refuses stays in `data.json`, unlinked, and the next load retries. A failed `data.json` write is retried the same way, and since the secrets already exist the next load links them instead of creating copies. Nothing moves while saving is blocked.

## Sync

IDs sync with `data.json`; keys do not. A second device gets the links and reports **No key** until the key is entered there once, under the same ID, even while another device's move is unconfirmed (that entry's key is the other device's copy). Two devices migrating the same key arrive at the same readable ID when it is free on both, so the synced links agree.
