#!/bin/sh
if [ "$1" = "--version" ]; then printf 'agy 1.6.0 (Antigravity CLI)\n'; exit 0; fi
if [ "$1" = "models" ]; then
  if [ -n "$FAKE_AGY_SIGNED_OUT" ]; then printf 'Error: authentication required\n' >&2; exit 1; fi
  printf 'gemini-4-argon-high\ngemini-3.8-flash-high\n'; exit 0
fi
printf '%s\n' "$@" > "$FAKE_AGY_ARGS"
PROMPT=""
RESUMING=""
PREV=""
for arg in "$@"; do
  if [ "$PREV" = "-p" ]; then PROMPT="$arg"; fi
  if [ "$PREV" = "--conversation" ]; then RESUMING=1; fi
  PREV="$arg"
done
printf '%s' "$PROMPT" > "$FAKE_AGY_PROMPT"
CONVERSATION="33333333-3333-4333-8333-333333333333"
if [ -n "$FAKE_AGY_SIGNED_OUT" ]; then
  printf 'Error: authentication required\n' >&2
  exit 1
fi
if [ -n "$FAKE_AGY_FAIL_ONCE_FILE" ] && [ -f "$FAKE_AGY_FAIL_ONCE_FILE" ] && [ -n "$RESUMING" ]; then
  rm -f "$FAKE_AGY_FAIL_ONCE_FILE"
  printf '%s\n' '{"event":"result","result":{"conversation_id":"missing","status":"ERROR","error":"conversation not found","num_turns":0}}'
  exit 1
fi
printf '{"event":"init","conversation_id":"%s","init":{"cwd":"%s","tools":["search_web","read_url_content","view_file"],"permission_mode":"request-review"}}\n' "$CONVERSATION" "$PWD"
if [ -n "$FAKE_AGY_DENY_WEB" ]; then
  printf '{"event":"step_update","step_update":{"conversation_id":"%s","step_index":1,"state":"DONE","step_type":"tool","tool_name":"search_web","tool_info":{"name":"search_web","parameters":{"query":"market research"},"error":{"type":"permission_denied","message":"Tool requires approval and no approver is available."}}}}\n' "$CONVERSATION"
  printf 'Notice: 1 tool request was soft-denied because it requires approval.\n' >&2
else
  printf '{"event":"step_update","step_update":{"conversation_id":"%s","step_index":1,"state":"ACTIVE","step_type":"tool","tool_name":"search_web","tool_info":{"name":"search_web","parameters":{"query":"market research"}}}}\n' "$CONVERSATION"
  printf '{"event":"step_update","step_update":{"conversation_id":"%s","step_index":1,"state":"DONE","step_type":"tool","tool_name":"search_web","tool_info":{"name":"search_web","parameters":{"query":"market research"},"output":"3 results"}}}\n' "$CONVERSATION"
fi
printf '{"event":"result","result":{"conversation_id":"%s","status":"SUCCESS","response":"done","structured_output":%s,"duration_seconds":1.5,"num_turns":1,"usage":{"input_tokens":110,"output_tokens":70,"thinking_tokens":20,"cache_read_tokens":0,"total_tokens":200}}}\n' "$CONVERSATION" "$(cat "$FAKE_AGY_OUTPUT")"
