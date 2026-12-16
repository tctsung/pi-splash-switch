# Rakazo Splash model switch

Part of [pi-splash-switch](../README.md): the Rakazo half of one Splash setup.
Its own instructions live here; the Pi extension is unaffected.

Rakazo's local provider (`provider=local`) talks to Splash through this proxy so a
model ID picked in Rakazo switches the one model Splash serves — the way Ollama
shows a list and each pick loads.

## What it does

1. Rakazo sends a chat request naming a model ID.
2. The proxy checks the ID against `RAKAZO_LOCAL_MODELS` in `~/rakazo/.env`, and
   refuses any other ID with 400.
3. If Splash serves a different model, it runs `splash-switch.sh <model-id>` and
   waits until Splash reports it ready (1–2 minutes for a large model).
4. It forwards the request to Splash on port 8000 and streams the reply back.

Splash serves one model at a time, so two locks keep this honest: `SWITCH_LOCK`
serializes the whole switch-plus-request, and `REQUEST_LOCK` keeps one request in
flight while it runs. `GET /v1/models` deliberately bypasses both locks — it is a
read of state, and queueing it behind a two-minute switch would stall every
client that polls it.

## Files

| Path | Role |
|---|---|
| `splash_proxy.py` | The proxy. Standard library only, port 8001. |
| `com.tctsung.rakazo-splash-proxy.plist.template` | launchd job template; `install.sh` fills in your paths. |
| `install.sh` | Links `splash-switch.sh` onto PATH, installs the launchd job, then health-checks it. |

`splash-switch.sh` is vendored one level up (`../splash-switch.sh`) and shared
with the Pi extension; the proxy runs that copy directly, so there is no
separate file to install or keep in sync.

## Install / reload

```sh
./install.sh    # writes the plist, bootstraps the job, checks /health
```

Logs land in `~/Library/Logs/Rakazo/splash-proxy.log`.

## Configuration

Everything the proxy needs comes from `~/rakazo/.env` (Rakazo's own file):

```env
RAKAZO_LOCAL_MODELS=<comma-separated Splash model IDs>
RAKAZO_LOCAL_MODELS_URL=http://host.docker.internal:8001/v1
RAKAZO_LOCAL_MODELS_API_KEY=<the key Rakazo already uses for Splash>
```

The key must match `SPLASH_API_KEY` in
`~/Library/Application Support/Splash/api-key.env` (created by the main
extension's `setup-launchd.sh`); Splash rejects requests without it.

Proxy settings are optional environment variables (defaults shown):

| Variable | Default |
|---|---|
| `SPLASH_PROXY_ENV_FILE` | `~/rakazo/.env` |
| `SPLASH_PROXY_SWITCH_SCRIPT` | The repo's `splash-switch.sh`, one level above `splash_proxy.py` |
| `SPLASH_PROXY_UPSTREAM` | `http://127.0.0.1:8000` |
| `SPLASH_PROXY_PORT` | `8001` |

Set them in the plist's `EnvironmentVariables` if your layout differs.

Restart with `docker compose -f docker-compose.images.yml up -d api worker`
(`restart` alone does not re-read `.env`).

## Notes

- Keep the API key set; the endpoint is unauthenticated otherwise.
- Adding an ID to `RAKAZO_LOCAL_MODELS` is all it takes to expose it; the ID must
  match Splash exactly and the model must be installed (`splash-switch <id>`
  refuses anything else).
- Switching is serialized, so a second Rakazo request waits rather than switching
  the model under the first one.