# Claudia

A local AI chat app: one HTML file plus a small Python server (standard library only).

## Run

```bash
python server.py
```

Open http://127.0.0.1:8083 (use this address, not the file itself).

The model proxies run separately:

| Models   | Default address         | Env var          |
|----------|-------------------------|------------------|
| Claude   | http://127.0.0.1:3001   | `CLAUDE_PROXY`   |
| DeepSeek | http://127.0.0.1:3000   | `DEEPSEEK_PROXY` |
| Arena    | http://127.0.0.1:3002   | `ARENA_PROXY`    |

## Features

- WebGL 3D orb and aurora background (on / still / off in Settings)
- Dark and light themes, accent colors, your name, custom instructions
- Live artifact preview, save to library, code highlighting
- Pinned and date-grouped chats, search, Markdown export, backup and restore
- `/` prompts, drag-and-drop files, voice input, read aloud

## Shortcuts

`Ctrl+K` search and actions · `Ctrl+Shift+O` new chat · `Enter` send · `Shift+Enter` new line

## Notes

- Chats are stored in your browser's local storage.
- The server only accepts requests from its own page on this computer.
- Voice input uses your browser's speech service, which may process audio online.
