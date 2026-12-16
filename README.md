# opencode-keypool

Use **several API keys / accounts of the same provider** in [OpenCode](https://opencode.ai) v2+ with
**redundancy**: when one account is rate-limited or rejected, the plugin transparently retries the *same
request* with the next account, **inside the same call**. Includes a `/keypool` TUI to manage providers,
accounts and per-agent model/fallback chains.

> Português: [README.pt-BR.md](README.pt-BR.md)

- **Sticky round robin per session** – a session keeps its account (good for provider prompt caching);
  new sessions rotate across accounts.
- **Failover in the same call** – on `401/402/403/429` (configurable) the request is re-sent with the next
  account; OpenCode never sees the failure unless *every* account fails.
- **Per-account cooldown** – a failing account rests (default 2 min for `429`, 1 h for auth errors) and comes back.
- **Safe by construction** – keys live in files (`chmod 600`) or env vars, are never written to `opencode.json`,
  logs, toasts or error messages. The TUI never asks you to type a key.
- **Works with `opencode-runtime-fallback`** – when all accounts fail, the error bubbles up and the next
  *model* in your fallback chain takes over (see [Fallback to another model](#fallback-to-another-model)).
- **Presets** – `opencode-go` sends the `x-opencode-session` header and a dedicated user agent that OpenCode Go requires.

> **Heads-up – provider terms.** Some providers (e.g. OpenCode Go) monitor abuse and may restrict the use of
> several accounts. This plugin is meant as **redundancy for accounts/keys you legitimately own** (personal +
> team, primary + backup), **not** as a way to bypass limits. Read your provider's terms before using it.

## Related project

[`opencode-multikey`](https://github.com/AB6162/opencode-multikey) (npm: `opencode-multikey`, by AB6162) has a similar goal and is
more mature on OpenCode Go specifics: it keeps keys in OpenCode's native credential store, understands the per-model
5-hour / weekly / monthly quota windows, and ships a rich dashboard, a headless tool and a v1 migration.
`opencode-keypool` takes a different angle: keys in `0600` files or env vars for **any** provider, sticky per-session
rotation, a re-send inside the same call (not tied to the host's retry budget), and a TUI to edit each agent's model and
fallback chain. Pick what fits you. **Do not enable both for the same provider** – both rewrite the `Authorization` header.

## Requirements

- OpenCode **v2.4+** (developed and verified against **2.4.2**). The plugin uses the v2 plugin API
  (`@opencode/plugin`), including experimental session HTTP hooks that may change between releases.
- OpenCode runs the TypeScript source directly (Bun) – nothing to build.
- Node ≥ 22.6 is only needed to run the test-suite.

## Install

Add the package to your `opencode.json` (this also loads the `/keypool` TUI part automatically):

```jsonc
{
  "plugins": [
    {
      "package": "opencode-keypool",
      "options": { "configFile": "~/.config/opencode/keypool.jsonc" } // optional, this is the default
    }
  ]
}
```

or let OpenCode do it for you: `opencode plugin add opencode-keypool` (npm) or
`opencode plugin add git+https://github.com/ViFigueiredo/opencode-keypool.git` (Git; replace `ViFigueiredo`). `plugin add` only
accepts an npm package name or a Git specifier – not a local folder or tarball. From a local checkout, put the
absolute path in `plugins` (`"package": "/path/to/opencode-keypool"`).

**Restart OpenCode** after changing the `plugins` list. When updating a plugin installed from Git, OpenCode reuses its
cache: run `opencode plugin remove <spec>`, delete its folder under `~/.cache/opencode/npm/`, then add it again.

## Quick start (OpenCode Go with two accounts)

1. Declare **one** provider in `opencode.json`. Its own `apiKey` is only a placeholder – the plugin replaces it per request:

   ```jsonc
   {
     "providers": {
       "go": {
         "name": "OpenCode Go",
         "package": "aisdk:@ai-sdk/openai-compatible",
         "settings": { "baseURL": "https://opencode.ai/inference/go/v1", "apiKey": "unused" },
         "models": { "deepseek-v4.1-flash": { "name": "DeepSeek V4.1 Flash" } }
       }
     }
   }
   ```

2. Put each key in its own file, readable only by you (never paste keys into config or issues):

   ```sh
   mkdir -p -m 700 ~/.config/opencode/secrets
   install -m 600 /dev/null ~/.config/opencode/secrets/go_personal_key
   install -m 600 /dev/null ~/.config/opencode/secrets/go_team_key
   # paste each key into its file with your editor
   ```

3. Create `~/.config/opencode/keypool.jsonc`:

   ```jsonc
   {
     "version": 1,
     "providers": {
       "go": {
         "preset": "opencode-go",
         "accounts": [
           { "name": "personal", "keyFile": "~/.config/opencode/secrets/go_personal_key" },
           { "name": "team",     "env": "GO_TEAM_KEY" }            // or read it from an env var
         ]
       }
     }
   }
   ```

4. Restart OpenCode and use `go/deepseek-v4.1-flash`. Or skip steps 2–3 and run **`/keypool`** in the TUI.

## Configuration reference (`keypool.jsonc`)

| Field | Where | Default | Meaning |
|---|---|---|---|
| `version` | root | – | Must be `1`. |
| `providers.<id>` | root | – | `<id>` is the provider id from `opencode.json`. Providers not listed are untouched. |
| `accounts[].name` | provider | – | Unique, `[A-Za-z0-9_-]+`. Shown in logs/TUI. |
| `accounts[].keyFile` / `.env` | provider | – | **Exactly one** of them. `keyFile` must be an **absolute path or start with `~/`** (relative paths are refused – they would depend on where OpenCode was started), must not contain a `.git` segment, and must be mode `0600` (group/other-readable files are refused). |
| `preset` | provider | none | `"opencode-go"`: adds `x-opencode-session` + a dedicated `User-Agent`. |
| `auth` | provider | `{header:"Authorization",scheme:"Bearer"}` | e.g. `{ "header": "x-api-key" }` (no scheme → raw key). |
| `sticky` | provider/root | `"session"` | `"session"` or `{ "requests": N }` (rotate after N requests). |
| `failoverStatuses` | provider/root | `[401,402,403,429]` | HTTP statuses that trigger failover. |
| `cooldownMs` | provider/root | `{ "429": 120000, "auth": 3600000 }` | Cooldown per failure type. |

The file is re-read when it changes (by mtime); an invalid edit keeps the last valid config. Validation errors are **never silent**:
they are written once to the log as a `config_invalid` event (messages only – no keys) and shown in `/keypool → Status`.
Options: `KEYPOOL_OFF=1` (environment of the OpenCode server) disables the plugin.

## How failover works

```
request ──▶ account of the session (sticky)
              │ 401/402/403/429
              ▼
        cooldown that account ──▶ re-send the SAME request with the next account ──▶ response
                                   all accounts failed ──▶ last error goes to OpenCode
```

Account and request copy are tied to the individual HTTP request (OpenCode can fire several requests at once in
one session, e.g. title + main). If every account is cooling down, the plugin still uses the session's last
account as a last resort instead of a placeholder key. Events (`assign`, `failover`, `exhausted`, `no_account`)
are appended to `~/.local/share/opencode/telemetry/keypool.jsonl` – account *names* and statuses only, never keys or bodies.

### Fallback to another model

When every account fails, OpenCode's own retry runs and then the error surfaces. Pair the plugin with
[`opencode-runtime-fallback`](https://www.npmjs.com/package/opencode-runtime-fallback) to continue on another model.
**Important:** its default `retry_on_errors` is `[429,500,502,503,504]`; add the auth statuses or a `401/402/403` from
both accounts will *not* trigger the next model:

```jsonc
{ "package": "opencode-runtime-fallback",
  "options": { "retry_on_errors": [401,402,403,429,500,502,503,504],
               "fallback_models": ["other-provider/model"], "foreground_task_fallback": false } }
```

## The `/keypool` TUI

Type `/keypool` (or open the command palette). Everything shows a diff and asks for confirmation before writing;
a dated backup is made first, and **Undo** restores it.

- **Accounts & providers** – add/remove accounts. For a key *file* the TUI creates the empty file with mode `0600`
  (never overwriting an existing one) and tells you to paste the key **outside the TUI**.
- **Subagents & fallback** – pick an agent, its primary model and its fallback chain (writes the agent's `.md`
  and `opencode-fallback.jsonc`).
- **Status** – accounts per provider (names only), config errors, recent log lines.

The UI text is currently in Portuguese (pt-BR).

## Verified behavior and known limits

Verified against OpenCode 2.4.2 in a clean container with a mock OpenAI-compatible server: failover `A(429) → B`,
both accounts failing, concurrent requests in one session, the chain `bad(401) → a(429) → other model`, config
churn, and the real `/keypool` menu and **add-account** flow (diff, confirmation, `0600` key file, dated backup).
The **Status** screen was driven in a real TUI too. The remove / subagents / undo flows are covered by unit tests with a
fake host but were not driven in a real TUI. Not covered / known:

- Only 2.4.2 was tested; the HTTP hooks are experimental upstream.
- If failover never happens, look at `~/.local/share/opencode/telemetry/keypool.jsonl`: a `config_invalid` line tells you why.
- Config and `plugins` changes need an OpenCode restart (the config file itself is re-read live).
- State (cooldowns, session→account) is in memory; it resets on restart.
- Title generation is not covered by `opencode-runtime-fallback` (upstream design); a title can fail while the answer succeeds.
- Editing an existing compact one-line `keypool.jsonc` through the TUI reformats nearby entries (comments are kept).
- The re-send has a 30 s deadline to receive the response *headers* (a slow streaming body is never cut) and honors the
  host's cancellation. Request bodies above 16 MiB are not copied, so they get no failover.
- File permissions: the `0600` check uses POSIX mode bits; on Windows it is skipped – protect the key file with NTFS ACLs.
- Redaction covers common key formats (`sk-`, `sk-ant-`, `oc_`, GitHub, AWS, Slack, Google `AIza`, JWT, xAI, Groq,
  Hugging Face, Perplexity, `Bearer …`); it is a last line of defense – the code avoids logging keys in the first place.

## Security

Keys are read from `0600` files or env vars at request time and never logged. See [SECURITY.md](SECURITY.md) to
report vulnerabilities (private advisory – do not paste real keys in issues).

## Development

```sh
npm ci
npm test            # node --test checks/*.check.ts  (Node >= 22.6)
npm run pack:check  # what would be published
```

The design is in [`docs/specs/opencode-keypool.md`](docs/specs/opencode-keypool.md); tests live in `checks/`
(test-first; the host-facing layers are exercised with a fake `ctx` in `checks/helpers/fake-tui.ts`).
Publishing steps for maintainers: [`docs/PUBLISHING.md`](docs/PUBLISHING.md).

## License

MIT – see [LICENSE](LICENSE).
