#!/bin/sh
if [ "$1" = "--version" ]; then printf '0.98.0 (Codex CLI)\n'; exit 0; fi
if [ "$1" = "login" ] && [ "$2" = "status" ]; then printf 'Logged in\n'; exit 0; fi
printf '%s\n' "$@" > "$FAKE_CODEX_ARGS"
cat > "$FAKE_CODEX_PROMPT"
RESUMING=""
for arg in "$@"; do if [ "$arg" = "resume" ]; then RESUMING=1; fi; done
if [ -n "$FAKE_CODEX_FAIL_ONCE_FILE" ] && [ -f "$FAKE_CODEX_FAIL_ONCE_FILE" ] && [ -n "$RESUMING" ]; then
  rm -f "$FAKE_CODEX_FAIL_ONCE_FILE"
  printf 'No session found for thread\n' >&2
  exit 1
fi
OUT_FILE=""
PREV=""
for arg in "$@"; do
  if [ "$PREV" = "-o" ] || [ "$PREV" = "--output-last-message" ]; then
    OUT_FILE="$arg"
  fi
  PREV="$arg"
done
if [ -n "$OUT_FILE" ] && [ -n "$FAKE_CODEX_OUTPUT" ]; then
  cp "$FAKE_CODEX_OUTPUT" "$OUT_FILE"
fi
printf '%s\n' '{"type":"thread.started","thread_id":"22222222-2222-4222-8222-222222222222"}'
printf '%s\n' '{"type":"item.started","item":{"id":"item_1","type":"web_search","query":"market research"}}'
printf '%s\n' '{"type":"turn.completed","usage":{"input_tokens":110,"output_tokens":90}}'
