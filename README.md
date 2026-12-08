# pi-splash-switch

Switch the model served by [Splash](https://github.com/incoai/splash) from Pi's `/model` picker. The extension runs the existing `splash-switch.sh` helper and shows the server's loading progress in the Pi TUI.

## Requirements

- macOS with [Pi](https://github.com/earendil-works/pi) and Splash installed.
- Splash installed with Homebrew for the `splash-pull` command.
- An installed Splash model listed in Pi's `splash` provider.
- The switch helper at `~/Library/Application Support/Splash/splash-switch.sh`.
- Splash's launchd log at `~/Library/Logs/Splash/launchd.stdout.log`.

This extension uses the existing Splash setup; it does not install models or configure the server.

## Install

```sh
pi install git:github.com/tctsung/pi-splash-switch
```

For this local checkout:

```sh
pi install ~/code/pi-splash-switch
```

To make `splash-pull` available in `PATH` from this checkout:

```sh
ln -s ~/code/pi-splash-switch/bin/splash-pull "$(brew --prefix)/bin/splash-pull"
```

## Use

| In Pi | What it does |
|---|---|
| `/model` | Select a model from the `splash` provider. The extension switches Splash to it. |
| `/new` | Starts with Pi's configured default model; the extension switches Splash to match it. |
| Switch progress | Shows stopping, loading, and warmup status above the editor and in the footer. |
| `/splash` | Shows the model configured in the switch helper. |

The bar tracks Splash warmup steps (`n/N`); model loading itself has a text status, not a percentage. Before sending a request for the newly selected Splash model, the extension waits for the switch helper and a fresh `Ready` log entry for that model. If switching fails, Pi reports the failure; the request may still fail until the selected model matches the model Splash is serving.

## Download models

```sh
splash-pull unsloth/Qwen4-35B-A3B-GGUF:UD-Q4_K_M
```

This calls Splash's bundled Python model installer and `prepare` command. It shows Splash's download progress and does not start or switch the server.

## Configure models

Add installed models to Pi's `splash` provider in `~/.pi/agent/models.json`. The switch helper must be able to find each model under Splash's models directory.

For a packaged Homebrew install, Splash keeps model links and metadata under `~/Library/Application Support/Splash/models`; weight files are stored in the Hugging Face cache, normally `~/.cache/huggingface/hub`. `SPLASH_DATA_DIR`, `HF_HOME`, and `HF_HUB_CACHE` can change those locations. Switching models does not delete them; deleting a model in Splash removes its installation and cache files that are no longer shared.

## Verify

In Pi, select two installed Splash models from `/model`, watch the progress widget, then run `/splash`. A prompt submitted during a switch should wait for the selected model to report ready.
