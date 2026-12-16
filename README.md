# pi-splash-switch

Serve [Splash](https://github.com/incoai/splash) models straight from Pi's `/model` picker. Ollama-style on macOS: pull a model, pick it in `/model`, and Pi swaps the Splash server to it with live load and warmup progress — then your first prompt waits until the model is ready. Everything stays on `127.0.0.1`. Rakazo users can get the same switching in [Rakazo](https://github.com/elie222/rakazo) via the add-on in [`rakazo/`](rakazo/README.md).

## Requirements

- macOS with [Pi](https://github.com/earendil-works/pi) and Splash installed with Homebrew (`brew install incoai/tap/splash`)

Installed Splash models are detected automatically; no `models.json` editing is needed.

To override any setting for a model (for example `maxTokens` or `thinkingLevelMap`), add the `splash` provider to `~/.pi/agent/models.json` as usual; those settings take precedence.

```json
{
  "providers": {
    "splash": {
      "baseUrl": "http://127.0.0.1:8000/v1",
      "api": "openai-completions",
      "apiKey": "!printenv SPLASH_API_KEY",
      "models": [
        { "id": "unsloth/Qwen4-35B-A3B-GGUF:UD-Q4_K_M", "reasoning": true, "contextWindow": 1048576, "maxTokens": 32768 }
      ]
    }
  }
}
```

## Install

```sh
pi install npm:pi-splash-switch
```

From source instead:

```sh
pi install git:github.com/tctsung/pi-splash-switch
```

Then create the launchd-managed server the extension drives. It lives inside the installed package, so run it from there (substitute your install path):

```sh
~/.pi/agent/git/github.com/tctsung/pi-splash-switch/setup-launchd.sh [owner/repo:variant]
```

The script creates `serve-model.sh`, `api-key.env`, and the launchd job under `~/Library/...` — Splash and this repo are the only inputs. It is idempotent: existing files are never overwritten, and it only loads the job if it is not running yet. Without an argument it picks the first installed model; pull one first (below) or pass a model explicitly.

## Update

```sh
pi update --extensions
```

Pi fetches and resets the package from GitHub. The switch script ships inside the package, so nothing needs re-copying, and `setup-launchd.sh` never needs re-running after an update.

## Use

| In Pi     | What it does                                                                          |
| --------- | ------------------------------------------------------------------------------------- |
| `/model`  | Select a model from the `splash` provider. The extension switches Splash to it, and it becomes the default model for the session. |
| `/model` (non-splash) | Selecting a model from another provider (e.g. Ollama) stops the Splash server so it does not keep its weights in memory. Switching back to a Splash model restarts it. |
| `/splash` | Shows the model currently loaded in Splash, plus every `splash` model you could switch to. |

Switching takes some time. The extension shows progress while Splash stops, loads, and warms the new model, and waits until the model is ready before sending the first request to it. Before loading a Splash model the switch script also unloads any running Ollama models, so only one backend holds memory at a time — this applies to Rakazo switching too.

## Download models

Browse available models at [incoai/splash#models](https://github.com/incoai/splash#models), then pull one with Splash's own installer:

```sh
P=$(brew --prefix splash)
"$P/libexec/python/bin/python3" "$P/libexec/install/models.py" --model unsloth/Qwen4-35B-A3B-GGUF:UD-Q4_K_M prepare
```

This shows Splash's download progress. It does not start or switch the server.

The repo also ships `bin/splash-pull`, a wrapper around the same command. To use it, link it onto your PATH:

```sh
ln -s ~/.pi/agent/git/github.com/tctsung/pi-splash-switch/bin/splash-pull /opt/homebrew/bin/splash-pull
```

`bin/splash-list` (same symlink trick) lists your installed models with sizes and marks the one Splash is configured to serve.

### Where models are saved

With the Homebrew install, Splash's model links and metadata are under `~/Library/Application Support/Splash/models`; the weight files are normally in `~/.cache/huggingface/hub`. Switching models or starting a new Pi session does not delete them. Removing a model in Splash can delete cache files that are no longer shared.

Set `SPLASH_DATA_DIR`, `HF_HOME`, or `HF_HUB_CACHE` to change these locations.
