# pi-splash-switch

Switch the model served by [Splash](https://github.com/incoai/splash) from Pi's `/model` picker. The extension runs the existing `splash-switch.sh` helper and shows the server's loading progress in the Pi TUI.

## Requirements

- macOS with [Pi](https://github.com/earendil-works/pi) and Splash installed.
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

## Use

| In Pi | What it does |
|---|---|
| `/model` | Select a model from the `splash` provider. The extension switches Splash to it. |
| Switch progress | Shows stopping, loading, and warmup status above the editor and in the footer. |
| `/splash` | Shows the model configured in the switch helper. |

The bar tracks Splash warmup steps (`n/N`); model loading itself has a text status, not a percentage. Before sending a request for the newly selected Splash model, the extension waits for the switch helper and a fresh `Ready` log entry for that model. If switching fails, Pi reports the failure; the request may still fail until the selected model matches the model Splash is serving.

## Configure models

Add installed models to Pi's `splash` provider in `~/.pi/agent/models.json`. The switch helper must be able to find each model under `~/Library/Application Support/Splash/models`.

## Verify

In Pi, select two installed Splash models from `/model`, watch the progress widget, then run `/splash`. A prompt submitted during a switch should wait for the selected model to report ready.
