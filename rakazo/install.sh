#!/bin/sh
# Install the Rakazo Splash proxy as a launchd job for the current user.
# Usage: ./install.sh   (re-run after edits; it reloads the service)
set -eu

REPO=$(cd "$(dirname "$0")" && pwd)
SWITCH_SRC="$REPO/../splash-switch.sh"
SWITCH_DEST="$HOME/Library/Application Support/Splash/splash-switch.sh"
LABEL=com.tctsung.rakazo-splash-proxy
PLIST="$HOME/Library/LaunchAgents/$LABEL.plist"
LOGS="$HOME/Library/Logs/Rakazo"

# The proxy calls splash-switch.sh; install the repo's copy if Splash has none.
if [ ! -e "$SWITCH_DEST" ]; then
	mkdir -p "$(dirname "$SWITCH_DEST")"
	cp "$SWITCH_SRC" "$SWITCH_DEST"
	chmod +x "$SWITCH_DEST"
	ln -sf "$SWITCH_DEST" /opt/homebrew/bin/splash-switch 2>/dev/null || true
fi

mkdir -p "$LOGS"
sed -e "s|__REPO__|$REPO|g" -e "s|__LOGS__|$LOGS|g" \
	"$REPO/$LABEL.plist.template" >"$PLIST"

launchctl bootout "gui/$(id -u)/$LABEL" 2>/dev/null || true
launchctl bootstrap "gui/$(id -u)" "$PLIST"
launchctl kickstart -k "gui/$(id -u)/$LABEL"

for _ in 1 2 3 4 5; do
	if curl -sf -m 2 http://127.0.0.1:8001/health >/dev/null; then
		echo "installed; healthy on port 8001, logs at $LOGS/splash-proxy.log"
		exit 0
	fi
	sleep 1
done
echo "error: service did not answer /health; check $LOGS/splash-proxy.log" >&2
exit 1