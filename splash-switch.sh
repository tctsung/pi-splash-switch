#!/bin/sh
# Switch the launchd-managed Splash server to another installed model.
set -eu

PLIST="$HOME/Library/LaunchAgents/com.incoai.splash.server.plist"
SCRIPT="$HOME/Library/Application Support/Splash/serve-model.sh"
RECORD="$HOME/Library/Application Support/Splash/runtime/serve-8000.json"
LOG="$HOME/Library/Logs/Splash/launchd.stdout.log"
LABEL="com.incoai.splash.server"

current_model() {
	sed -n 's/.*--model \([^ ]*\).*/\1/p' "$SCRIPT" | head -1
}

wait_ready() {
	i=0
	while [ "$i" -lt 600 ]; do
		phase=$(sed -n 's/.*"phase":"\([^"]*\)".*/\1/p' "$RECORD" 2>/dev/null || true)
		if [ "$phase" = "ready" ]; then
			return 0
		fi
		if [ "$phase" = "failed" ]; then
			echo "error: server failed; see $LOG" >&2
			return 1
		fi
		i=$((i + 1))
		sleep 1
	done
	echo "error: server not ready after 600 s" >&2
	return 1
}

# Free Ollama's weights before Splash loads, so only one backend holds memory.
unload_ollama() {
	command -v ollama >/dev/null 2>&1 || return 0
	for m in $(ollama ps 2>/dev/null | awk 'NR>1 {print $1}'); do
		ollama stop "$m" >/dev/null 2>&1 || true
	done
}

case "${1:-}" in
"")
	echo "usage: splash-switch.sh <model-id> | status | stop"
	exit 2
	;;
stop)
	launchctl unload "$PLIST" 2>/dev/null || true
	echo "stopped"
	exit 0
	;;
status)
	if launchctl list "$LABEL" >/dev/null 2>&1; then
		echo "loaded: $(current_model)"
	else
		echo "stopped"
	fi
	exit 0
	;;
esac

target="$1"
old=$(current_model)

if [ "$target" = "$old" ] && launchctl list "$LABEL" >/dev/null 2>&1; then
	echo "already serving $target"
	exit 0
fi

models_dir="$HOME/Library/Application Support/Splash/models"
owner=${target%%/*}
variant=${target#*/}
found=""
if [ -n "$owner" ] && [ -n "$variant" ] && [ "$owner" != "$variant" ]; then
	found=$(find "$models_dir/$owner" -maxdepth 1 -name "$variant" 2>/dev/null | head -1)
fi
if [ -z "$found" ]; then
	echo "error: $target is not installed; pull it first (see the README)" >&2
	exit 1
fi

unload_ollama

launchctl unload "$PLIST" 2>/dev/null || true

i=0
while [ "$i" -lt 30 ]; do
	if ! lsof -iTCP:8000 -sTCP:LISTEN >/dev/null 2>&1; then
		break
	fi
	i=$((i + 1))
	sleep 1
done

sed -i '' "s|--model [^ ]*|--model $target|" "$SCRIPT"

launchctl load "$PLIST"

if wait_ready; then
	echo "switched: $old -> $target"
else
	sed -i '' "s|--model [^ ]*|--model $old|" "$SCRIPT"
	launchctl unload "$PLIST" 2>/dev/null || true
	launchctl load "$PLIST"
	echo "error: switch failed; restored $old" >&2
	exit 1
fi