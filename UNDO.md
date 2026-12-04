# Undo log

Every externally visible action taken while building v0.1, and how to reverse it.

| # | When (UTC) | Action | How to undo |
|---|---|---|---|
| 1 | 2026-12-04 | Pushed branch `v0.1` to `Axia-Growth/telephony-for-twenty` | Close the PR, then `git push origin --delete v0.1` |
| 2 | 2026-12-04 | Opened the v0.1 pull request into `main` | Close the PR (nothing is merged; `main` still holds only the initial README) |

Nothing was published to npm, nothing was deployed, no provider resources
(numbers, connections, credentials) were created, and no message was sent to
anyone. The npm publish workflow exists but only runs on a GitHub release or a
manual dispatch, and it needs an `NPM_TOKEN` secret that is not configured.
