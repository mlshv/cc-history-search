# cc-history-search

A dead-simple Claude Code plugin for searching past conversations. No fancy FTS or vector DBs, just straightforward file searches. Zero deps, no setup - install and forget.

Auto-injects session count and dates on startup so Claude knows what's there without reloading everything. Adds a `search_past_chats` skill for quick keyword searches of your past convos in `~/.claude/projects/`.

## Installation

```
/plugin marketplace add mlshv/cc-history-search
/plugin install cc-history-search@cc-history-search
```

## Features

- **Session count on startup** - See how many past sessions exist and their date range
- **Keyword/regex search** - Find sessions matching specific terms
- **Date filtering** - Filter results by date range
- **Assistant response search** - Optionally include Claude's responses in search
- **Context display** - Show surrounding messages for matches
- **Session retrieval** - Get full conversation content by session ID
- **Auto-invoked skill** - Claude automatically searches when you ask about past conversations

## Usage

### Automatic (via Skill)

Just ask Claude about past conversations:

- "What did we discuss about authentication?"
- "Did we talk about MCP servers before?"
- "Find our conversation about database migrations"
- "Show me more from that session"

Claude will automatically search and retrieve relevant history.

### Manual (via Scripts)

#### Search Sessions

```bash
node scripts/search-history.js "<query>" [options]
```

**Options:**

| Option | Description |
|--------|-------------|
| `--regex` | Use regex pattern matching |
| `--limit N` | Max results (default: 10) |
| `--after YYYY-MM-DD` | Only sessions after this date |
| `--before YYYY-MM-DD` | Only sessions before this date |
| `--include-assistant` | Search Claude's responses too |
| `--context N` | Show N messages around each match |

**Examples:**

```bash
# Basic search
node scripts/search-history.js "authentication"

# Regex search
node scripts/search-history.js --regex "api.*token"

# Date filtered
node scripts/search-history.js --after 2026-01-01 "mcp"

# With assistant responses and context
node scripts/search-history.js --include-assistant --context 2 "error handling"
```

#### Get Session Content

```bash
node scripts/get-session.js <session-id> [options]
```

**Options:**

| Option | Description |
|--------|-------------|
| `--around "text"` | Center output on message containing text |
| `--context N` | Messages before/after with --around (default: 10) |
| `--offset N` | Start from message N (for pagination) |
| `--limit N` | Max messages to return (default: 20) |

**Examples:**

```bash
# Get first 20 messages
node scripts/get-session.js abc123-def456

# Get context around specific content
node scripts/get-session.js abc123 --around "authentication" --context 5

# Paginate through session
node scripts/get-session.js abc123 --offset 20 --limit 20
```

## How It Works

1. **SessionStart Hook** - On each session start, injects a message like:
   ```
   [History: 47 past sessions, Dec 16, 2025 - Jan 9, 2026. Ask me to "search past chats for <topic>" to find relevant context.]
   ```

2. **Search** - Scans JSONL files in `~/.claude/projects/{project-path}/` for matching messages

3. **Session Titles** - Derived from the first user message (truncated to 280 chars)

4. **Token Efficient** - Returns summaries and excerpts, not full conversations

## Plugin Structure

```
cc-history-search/
├── .claude-plugin/
│   └── plugin.json           # Plugin manifest
├── hooks/
│   ├── hooks.json            # Hook configuration
│   └── session-start.js      # SessionStart hook
├── scripts/
│   ├── search-history.js     # Search implementation
│   └── get-session.js        # Session retrieval
├── skills/
│   └── search-past-chats/
│       └── SKILL.md          # Model-invoked skill
└── package.json
```

## License

MIT
