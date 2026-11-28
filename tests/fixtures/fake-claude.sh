#!/bin/sh
if [ "$1" = "--version" ]; then printf '2.1.0 (Claude Code)\n'; exit 0; fi
if [ "$1" = "auth" ]; then printf '{"loggedIn":true}\n'; exit 0; fi
printf '%s\n' "$@" > "$FAKE_CLAUDE_ARGS"
cat > "$FAKE_CLAUDE_PROMPT"
printf '%s\n' '{"type":"system","subtype":"init","session_id":"11111111-1111-4111-8111-111111111111"}'
printf '%s\n' '{"type":"assistant","message":{"content":[{"type":"tool_use","name":"WebSearch","input":{}}]},"session_id":"11111111-1111-4111-8111-111111111111"}'
printf '{"type":"result","subtype":"success","is_error":false,"session_id":"11111111-1111-4111-8111-111111111111","usage":{"input_tokens":125,"output_tokens":75},"structured_output":%s}\n' "$(cat "$FAKE_CLAUDE_OUTPUT")"
