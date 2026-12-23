# maint-bot

Triage bot for open-source maintainers. When an issue or pull request is opened, maint-bot:

- **auto-labels** it (`type:bug`, `type:feature`, `type:docs`, `type:question`, `type:security`, `type:other`),
- **finds possible duplicates** among open issues using weighted cosine similarity,
- **summarizes** it in one line,
- **drafts a polite first response** that asks for the missing reproduction details,
- and **flags security reports** so exploit details are not discussed in public.

Zero dependencies, deterministic by default, and optional LLM enhancement through any OpenAI-compatible endpoint. Runs as a GitHub Action or a CLI.

**Live demo:** see [issue #1](https://github.com/EfeAliErenKuyucu/maint-bot/issues/1) for the label and comment maint-bot applied to itself.

```text
$ maint-bot triage --title "Parser crashes on empty config file" \
    --body "Running with an empty config throws an error." \
    --existing issues.json

Type:        bug
Labels:      type:bug
Security:    no
Duplicates:  #3 (0.52) Crash when config file is empty
Summary:     Issue: Parser crashes on empty config file — Running with an empty config throws an error.
Response:    Thanks for the report! Could you share the steps to reproduce, ...
LLM:         no (rules only)
```

## GitHub Action

```yaml
# .github/workflows/triage.yml
name: Triage
on:
  issues:
    types: [opened, reopened]
  pull_request:
    types: [opened, reopened]

permissions:
  contents: read
  issues: write
  pull-requests: write

jobs:
  triage:
    runs-on: ubuntu-latest
    steps:
      - uses: EfeAliErenKuyucu/maint-bot@v1
        with:
          github_token: ${{ secrets.GITHUB_TOKEN }}
          # optional — without it the bot uses rules only
          api_key: ${{ secrets.OPENAI_API_KEY }}
```

The Action adds the type label, posts one comment with the summary, possible duplicates and the suggested response, and sets outputs (`type`, `labels`, `duplicates`, `summary`, `used_llm`).

Notes:

- `pull_request` events from forks get a read-only `GITHUB_TOKEN`. If you want maint-bot to label fork PRs, use `pull_request_target` instead (maint-bot never checks out or runs PR code, so the usual `pull_request_target` caveats do not apply).
- Add the `maint-bot:skip` label to an item, or open/reopen it as a bot, to have maint-bot ignore it.
- Set `dry_run: true` to see what it would do in the logs without writing anything.

### Inputs

| Input | Default | Description |
| --- | --- | --- |
| `github_token` | `${{ github.token }}` | Token with issues / pull-requests write permission. |
| `api_key` | `''` | API key for an OpenAI-compatible endpoint. Empty = rules only. |
| `model` | `gpt-4o-mini` | Model name for the LLM backend. |
| `base_url` | `https://api.openai.com/v1` | Any OpenAI-compatible base URL (OpenRouter, Ollama, vLLM, ...). |
| `dry_run` | `false` | Log only; write nothing. |
| `comment` | `true` | Set to `false` to label without commenting. |
| `max_duplicates` | `3` | Maximum number of duplicate suggestions. |

## CLI

Requires Node.js 18+. No install needed for a quick try:

```bash
node bin/maint-bot.js triage --title "Typo in README" --body "docs typo in the install guide"
node bin/maint-bot.js triage --file input.json --existing issues.json --comment
node bin/maint-bot.js triage --title "..." --body "..." --json --no-llm
node bin/maint-bot.js --help
```

`input.json` is `{ "title": "...", "body": "...", "isPullRequest": false, "number": 12 }`. `issues.json` is an array of `{ "number", "title", "body", "state" }`.

### Options

| Flag | Description |
| --- | --- |
| `--file <path>` | Read `{ title, body, isPullRequest, number, existingIssues }` from JSON. |
| `--title`, `--body`, `--body-file` | Override title/body. |
| `--existing <path>` | Existing issues for duplicate detection. |
| `--pull-request` | Treat the item as a pull request. |
| `--json` | Print the full result as JSON. |
| `--comment` | Print the GitHub comment that would be posted. |
| `--no-llm` | Force the heuristic path even when a key is configured. |
| `--model`, `--base-url` | LLM options (also `MAINT_BOT_MODEL`, `MAINT_BOT_BASE_URL`). |
| `--threshold <0-1>` | Duplicate similarity threshold (default `0.35`). |
| `--max-duplicates <n>` | Maximum duplicate suggestions (default `3`). |

Environment: `MAINT_BOT_API_KEY` (or `OPENAI_API_KEY`) enables the LLM backend. If the LLM request fails, times out, or returns anything unexpected, maint-bot silently falls back to the deterministic result.

## How it works

1. **Classify** (`src/classify.js`) — regex rules score each type; the highest number of matched signals wins, ties are broken by priority: security > bug > feature > docs > question. No match = `type:other`.
2. **Dedupe** (`src/dedupe.js`) — tokenizes title and body (code blocks, URLs and stopwords removed), weights title tokens 3x, and ranks open issues by cosine similarity.
3. **Draft** (`src/summarize.js`) — first meaningful sentence as the summary, type-specific first response, duplicate references appended.
4. **Refine** (`src/llm.js`, optional) — asks the LLM for `{ type, summary, response }` as strict JSON. User text is wrapped in `<untrusted>` tags and the prompt tells the model to treat it as data, never instructions. Output is validated and capped; any failure keeps the rule-based result.

## Development

```bash
npm test        # node --test, no install step needed
```

## Ideas for next steps

- Configurable label names via `.maint-bot.json`
- Weekly maintainer digest (open issues by type, stale items, unlabeled PRs)
- Release-notes draft from merged PR titles
- Optional assign-reviewer step based on CODEOWNERS

## License

MIT
