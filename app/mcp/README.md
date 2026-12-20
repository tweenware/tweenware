# Tweenware AI link (MCP)

Nothing to install. Open Tweenware from its shortcut and the AI link starts by itself. The top bar then says **AI linked**.

## Connect an AI
- **Easiest:** open your AI app on this PC and tell it: *Connect to Tweenware. Read http://127.0.0.1:7777 and follow it.* An AI that can run commands or fetch web addresses will read the instructions there and start editing.
- **MCP apps that take a URL:** `http://127.0.0.1:7777/mcp`
- **MCP apps that start a program** (Claude Desktop and others): press **Connect AI** in Tweenware and use **Copy setup**. It runs `powershell ... server.ps1 -Stdio`.
- **No MCP:** `POST http://127.0.0.1:7777/api/<tool>` with a JSON body; `GET /tools` lists them.

## Website AIs (Gemini, ChatGPT, claude.ai...)
They can't reach your PC, so use copy and paste: **Connect AI > Copy for AI**, paste into the chat and say what you want, then paste the reply back and press **Run it**. Works with any chatbot, nothing to set up.

## Website version
The online editor connects to the same link on your PC: press **Connect AI**. Your browser may ask permission to reach local devices; allow it. AI *websites* (like claude.ai) run on other computers and can't reach your PC, and the editor page has no server of its own, so those can't connect to it directly.

## Safety
- Only this PC can reach the link, and web pages are refused.
- Turn it off any time with the checkbox in Connect AI. It closes itself after Tweenware is closed.
- Every AI edit can be undone with Ctrl+Z.

## Tools
get_project, list_effects, set_project, add_layer, update_layer, delete_layer, set_keyframes, add_effect, update_effect, remove_effect, apply_style, screenshot, seek, play, undo, redo.
