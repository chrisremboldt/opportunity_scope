#!/bin/sh
# Mirrors the output of the real Antigravity CLI (agy 1.5.24) in print mode.
if [ "$1" = "--version" ]; then printf '1.5.24\n'; exit 0; fi
if [ "$1" = "models" ]; then
  if [ -n "$FAKE_AGY_SIGNED_OUT" ]; then printf 'error: authentication required\n' >&2; exit 1; fi
  printf 'Fetching available models...\ngemini-4-carbon-high\tGemini 4 Carbon (High)\nclaude-sonnet-5-5-medium\tClaude Sonnet 5.5 (Medium)\n'; exit 0
fi
printf '%s\n' "$@" > "$FAKE_AGY_ARGS"
PROMPT=""
RESUMING=""
PREV=""
for arg in "$@"; do
  if [ "$PREV" = "-p" ]; then PROMPT="$arg"; fi
  if [ "$PREV" = "--conversation" ]; then RESUMING="$arg"; fi
  PREV="$arg"
done
printf '%s' "$PROMPT" > "$FAKE_AGY_PROMPT"
ID="33333333-3333-4333-8333-333333333333"
NO_USAGE='"usage":{"input_tokens":0,"output_tokens":0,"thinking_tokens":0,"cache_read_tokens":0,"total_tokens":0},"finished_reason":"error"'
if [ -n "$FAKE_AGY_SIGNED_OUT" ]; then
  printf 'error: authentication required\n' >&2
  exit 1
fi
if [ -n "$FAKE_AGY_FAIL_ONCE_FILE" ] && [ -f "$FAKE_AGY_FAIL_ONCE_FILE" ] && [ -n "$RESUMING" ]; then
  rm -f "$FAKE_AGY_FAIL_ONCE_FILE"
  printf '{"event":"result","result":{"conversation_id":"%s","status":"ERROR","response":"","error":"conversation \\"%s\\" not found","duration_seconds":0.00009,"num_turns":0,%s}}\n' "$RESUMING" "$RESUMING" "$NO_USAGE"
  printf 'error: conversation "%s" not found\n' "$RESUMING" >&2
  exit 1
fi
printf '{"event":"init","conversation_id":"%s","init":{"model":"gemini-4-carbon-high","cwd":"%s","tools":["search_web","read_url_content","view_file","run_command"],"permission_mode":"request-review"}}\n' "$ID" "$PWD"
printf '{"event":"step_update","step_update":{"conversation_id":"%s","step_index":0,"state":"DONE","step_type":"user_input"}}\n' "$ID"
if [ -n "$FAKE_AGY_QUOTA" ]; then
  printf '{"event":"step_update","step_update":{"conversation_id":"%s","step_index":1,"state":"DONE","step_type":"error_message"}}\n' "$ID"
  printf '{"event":"result","result":{"conversation_id":"%s","status":"ERROR","response":"","error":"Individual quota reached. Please upgrade your subscription to increase your limits. Resets in 2h15m32s.","duration_seconds":0,"num_turns":1,%s}}\n' "$ID" "$NO_USAGE"
  printf 'error: Individual quota reached. Please upgrade your subscription to increase your limits. Resets in 2h15m32s.\n' >&2
  printf 'AGY_ERROR: {"short_error":"RESOURCE_EXHAUSTED (code 429): Individual quota reached.","status":"RESOURCE_EXHAUSTED","error_code":429,"code_kind":"http","retryable":true}\n' >&2
  exit 3
fi
SEARCH='"tool_name":"search_web","tool_info":{"name":"search_web","parameters":{"query":"market research"}'
printf '{"event":"step_update","step_update":{"conversation_id":"%s","step_index":2,"state":"ACTIVE","step_type":"tool",%s}}}\n' "$ID" "$SEARCH"
if [ -n "$FAKE_AGY_DENY_WEB" ]; then
  printf '{"event":"step_update","step_update":{"conversation_id":"%s","step_index":2,"state":"ERROR","step_type":"tool",%s,"error":{"type":"TOOL_ERROR","message":"permission check failed for search_web: Permission denied. Matches user-configured deny rule."}}}}\n' "$ID" "$SEARCH"
else
  printf '{"event":"step_update","step_update":{"conversation_id":"%s","step_index":2,"state":"DONE","step_type":"tool","duration_seconds":5.1,%s}}}\n' "$ID" "$SEARCH"
fi
# The model reaches for curl; the run-only deny rule refuses it and the run carries on.
CURL='"tool_name":"run_command","tool_info":{"name":"run_command","parameters":{"CommandLine":"curl -sL https://example.com/about"}'
printf '{"event":"step_update","step_update":{"conversation_id":"%s","step_index":4,"state":"ACTIVE","step_type":"tool",%s}}}\n' "$ID" "$CURL"
printf '{"event":"step_update","step_update":{"conversation_id":"%s","step_index":4,"state":"ERROR","step_type":"tool",%s,"error":{"type":"TOOL_ERROR","message":"permission check failed for command \\"curl -sL https://example.com/about\\": Permission denied for command(curl -sL https://example.com/about). Matches user-configured deny rule."}}}}\n' "$ID" "$CURL"
printf '{"event":"step_update","step_update":{"conversation_id":"%s","step_index":6,"state":"DONE","step_type":"finish","duration_seconds":0.3}}\n' "$ID"
printf '{"event":"result","result":{"conversation_id":"%s","status":"SUCCESS","response":"done","duration_seconds":9.9,"num_turns":1,"structured_output":%s,"usage":{"input_tokens":110,"output_tokens":70,"thinking_tokens":20,"cache_read_tokens":0,"total_tokens":200}}}\n' "$ID" "$(cat "$FAKE_AGY_OUTPUT")"
