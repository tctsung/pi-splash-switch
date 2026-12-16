#!/bin/sh
# Create the launchd-managed Splash server the extension drives.
# Idempotent: creates only what is missing and never overwrites existing files.
set -eu

SPLASH_DATA="$HOME/Library/Application Support/Splash"
PLIST="$HOME/Library/LaunchAgents/com.incoai.splash.server.plist"
SERVE="$SPLASH_DATA/serve-model.sh"
KEYFILE="$SPLASH_DATA/api-key.env"
LABEL="com.incoai.splash.server"

splash_bin=$(command -v splash 2>/dev/null || true)
if [ -z "$splash_bin" ]; then
	echo "error: splash not found; install it with: brew install incoai/tap/splash" >&2
	exit 1
fi

mkdir -p "$SPLASH_DATA" "$(dirname "$PLIST")" "$HOME/Library/Logs/Splash"

if [ ! -f "$KEYFILE" ]; then
	printf 'SPLASH_API_KEY=%s\n' "$(openssl rand -hex 24)" >"$KEYFILE"
	chmod 600 "$KEYFILE"
	echo "created $KEYFILE"
fi

if [ ! -f "$SERVE" ]; then
	model=${1:-}
	if [ -z "$model" ]; then
		cfg=$(find "$SPLASH_DATA/models" -mindepth 3 -maxdepth 3 -name config.json 2>/dev/null | head -1)
		if [ -n "$cfg" ]; then
			model=$(printf '%s' "$cfg" | sed "s|^$SPLASH_DATA/models/||; s|/config.json$||")
		fi
	fi
	if [ -z "$model" ]; then
		echo "error: no model given and none installed; pass one:" >&2
		echo "  setup-launchd.sh <owner/repo:variant>" >&2
		exit 1
	fi
	cat >"$SERVE" <<EOF
#!/bin/sh
set -a
. "\$HOME/Library/Application Support/Splash/api-key.env"
set +a
exec $splash_bin serve --model $model --no-webui --idle-release off
EOF
	chmod +x "$SERVE"
	echo "created $SERVE (model: $model)"
fi

if [ ! -f "$PLIST" ]; then
	cat >"$PLIST" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
	<key>KeepAlive</key>
	<true/>
	<key>Label</key>
	<string>$LABEL</string>
	<key>ProgramArguments</key>
	<array>
		<string>$SERVE</string>
	</array>
	<key>RunAtLoad</key>
	<true/>
	<key>StandardErrorPath</key>
	<string>$HOME/Library/Logs/Splash/launchd.stderr.log</string>
	<key>StandardOutPath</key>
	<string>$HOME/Library/Logs/Splash/launchd.stdout.log</string>
	<key>ThrottleInterval</key>
	<integer>10</integer>
	<key>WorkingDirectory</key>
	<string>$HOME</string>
</dict>
</plist>
EOF
	echo "created $PLIST"
fi

if launchctl list "$LABEL" >/dev/null 2>&1; then
	echo "job already loaded; nothing to do"
else
	launchctl bootstrap "gui/$(id -u)" "$PLIST"
	echo "loaded $LABEL"
fi