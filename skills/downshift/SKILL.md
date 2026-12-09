---
name: downshift
description: Check Downshift compatibility and its selected-provider mode or automatic quota threshold.
---

Read state with `bb plugin rpc call downshift economy_state --json`.
Downshift needs stock BB 0.51.0 or newer; older BB reports it as unsupported.
It works through BB's message dispatch hook: while ON it rewrites held turns of
the selected provider to the Downshift profile and pins it on the thread. Do not
patch a runtime or change thread options by hand to imitate it. A message held
with a Downshift reason is released once the profile applies; BB's Send now runs
it as requested. Edited-message re-sends and compaction are not intercepted.

Switch only on the user's request with `economy_set`, input `{enabled,
expectedGeneration, requestId, configurationId}`: the state's `generation` and
`configurationId`, and a fresh UUID per request (a repeated UUID is not applied
twice). A stale generation is refused as a conflict; re-read state and ask again.
OFF restores in the background: `phase: "disabling"` means threads are still
being restored, `"off"` means done. Held threads and their reasons are listed in
`pending` and, for an offline host or a model the host does not offer, `unavailable`.

New installs require an explicit main-model and Downshift-model selection from
BB’s live catalog. No provider or main model is preselected. OFF restores each
thread’s original profile. Optional auto uses the selected provider's native BB
quota on the primary machine at <=5% remaining. Exact primary-model limits and
real shared limits apply; Claude family matching uses explicit native metadata.
A low foreign-model limit alone cannot trigger it. A provider with no native
usage capability needs a quota source, never an estimated context/budget proxy.

Issuer keys give account scope. Without them the current provider/machine
connection is the scope: no invented identity and no replay of saved uncertain
connection decisions. A fresh decision gets a new UUID, durable save, another
fresh reading and generation CAS. Undetectable account changes are not proven isolated.
Manual OFF is durable until dated reset or confirmed >5% recovery for undated
quota. Anonymous undated groups require all original members to recover;
unknown/error, reorder, label changes or disappearance are not recovery.
Never toggle a user's global mode merely for QA; no model calls are needed.

## RPC reference

Call any method with `bb plugin rpc call downshift <method> --json`. Methods
with input take `--input-file <path>` holding JSON. A refusal, such as BB older than
0.51.0, a stale generation or a changed selection, exits non-zero
with a message. Read-only methods are safe to call at any time.

- `economy_state` (no input): the mode, phase, generation, profile, issue
  lists, `configurationId`, and the `automatic` status when auto is enabled.
- `economy_configuration` (no input): `{executionSupported, configuration}`,
  where `configuration` is the saved selection or `null`.
- `economy_catalog` with `{"providerId": null}`: the available providers and
  whether each one reports usage. With `{"providerId": "<id>"}` it also returns
  that provider's confirmed models, reasoning levels and service tiers.
- `economy_configure` with a full selection:
  `{"version":1,"providerId":"<id>","primaryModel":"<model>","profile":{"model":"<model>","reasoningLevel":"<id>","serviceTier":"default"},"autoEnabled":false}`.
  It checks the selection against the live catalog before saving and is
  refused when changing the selection unless Downshift is off and restoration
  has finished. An identical selection can return idempotently while on.
  `autoEnabled: true` requires a provider that reports usage.
- `economy_set` with
  `{"enabled":true,"expectedGeneration":<generation>,"requestId":"<new UUID>","configurationId":"<from economy_state>"}`
  switches the mode. Take `generation` and `configurationId` from a fresh
  `economy_state` for a new decision. If the result is uncertain, retry the
  exact original input, including `expectedGeneration`, `configurationId` and
  `requestId`; do not refresh a field under the old UUID. A new decision needs a new UUID. This changes the user's
  global mode: call it only when the user asks for a switch.

A full shared quota cannot be bypassed by choosing a smaller model.

Turn Downshift OFF before disabling or uninstalling it; removed while ON, touched
threads keep the Downshift model until changed by hand. The quota adapter reads
only the selected provider on the primary machine, never a sum of accounts or
unrelated providers. All user-facing Downshift text is English.

## Recovery after a manual-state storage failure

Manual OFF remains available when saving automatic suppression fails. An OFF
generation without a matching durable manual checkpoint pauses automatic
activation across plugin reloads. Unknown quota, recovery or a storage repair
alone never clears this pause. Turn Downshift on manually when the user is ready;
a successful manual switch and checkpoint save restore normal automatic behavior.
Do not toggle merely to clear this warning during QA.

If automatic suppression cannot be saved and no durable pause can be confirmed,
the RPC reports a refusal even though the current mode is off. Retry manual OFF
after repairing storage before reloading. A failed request is not a confirmed
durable pause; no temporary ON is used to manufacture a generation change.
