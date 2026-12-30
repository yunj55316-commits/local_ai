# Claudia web (v3.3.0)

Claudia is an AI agent with a 3D studio. Her avatar walks between the whiteboard (plan), desk (writing files),
bookshelf (reading), terminal (running JavaScript) and build pad (3D objects) as she works.

Claudia is an independent project. It is not affiliated with Anthropic.

## Run

Needs Node 20+ and PostgreSQL.

    npm install
    cp .env.example .env        # fill in the values
    npx drizzle-kit push        # create tables (edit drizzle.config.json if your database differs)
    npm run build && npm start

## Model

Set one of these. With neither, the app runs in a scripted demo mode.

| variable | use |
|----------|-----|
| `ANTHROPIC_API_KEY` | Claude through the official API (takes priority) |
| `CLAUDIA_API_KEY`, `CLAUDIA_BASE` | any OpenAI-compatible API with streaming and tool calls, as in the terminal Claudia |
| `CLAUDIA_MODEL` | full model id to select by default (aliases like `qwen` are not expanded) |
| `CLAUDIA_PASSWORD` | lock the app; **set this before putting it online**, or visitors can spend your API credit |

## What's in it

- Modes: **Agent** (all tools), **Plan** (read-only), **Chat** (no tools)
- Saved chats with search, star, rename, delete, edit, retry, stop, feedback and Markdown export
- Workspace files with upload, editor, version history, download and sandboxed HTML/SVG/Markdown preview
- Memory and custom instructions
- `run_javascript` runs in a QuickJS sandbox with time and memory limits, without network or disk access
- Voice input, read aloud, dark theme, mobile layout, slash commands

One user, one shared workspace: there are no separate accounts.
