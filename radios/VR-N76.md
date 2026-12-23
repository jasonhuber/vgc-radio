# VGC VR-N76

The radio this tooling was built against. Station: **N7WGP**, DM43bg.

## Capacity

| Source | Groups | Slots/group | Total |
|---|---|---|---|
| Vendor + dealer specs | 6 | 32 | 192 |
| Reported by this radio over BLE | **0 or 1 (suspect)** | **32 (correct)** | — |

`channel_count` comes back as 32 and matches the specs. `region_count` comes
back too low, which is why the app lets you override the group count manually.
Set **groups = 6, slots = 32**.

Some dealer pages also claim "12 channel banks" or "16 × 12". All variants
total 192, so the sources agree on capacity and disagree on arrangement.
32 slots per group is the figure measured over the wire, so trust that one.

**2026-12-23:** over RFCOMM, fw 147, decoded with benlink, this radio reported
`region_count` 6 and `channel_count` 32. That conflicts with the 0-or-1
reading above. The app decodes the field with the same layout, so the cause is
unknown; re-check it the next time the app connects.

## Firmware

This radio runs **0.9.3** (`soft_ver` 147, 2026-12-23). `soft_ver` is one hex
digit per part, so 150 is 0.9.6. All writing has been tested on 147 only, and
the programmer asks before writing to anything else.

**0.9.6-2** came out in November 2026 (BTECH's UV-Pro changelog; Vero's own page
could not be read). Before updating, press **Back up all groups** and keep the
downloaded file, which **Load backup file** can restore. It covers channels and group names, not radio or APRS settings.
After updating, read everything and compare before the first write, then add the
version to `TESTED_FIRMWARE` in `vgc-programmer.html`.

## Bluetooth

- Address as a Classic device: `38:D2:00:00:F8:D9`, presents as **Headset**.
  That is the audio profile and is irrelevant to control.
- Control runs over **BLE GATT** and is reachable from a browser.
- **Requires a bonded link.** Put the radio into pairing mode from its own
  menu, then accept the OS pairing prompt. Without a bond it accepts the
  connection and drops it within a second, which looks like a connection
  failure rather than a pairing problem.
- Serves **one controller at a time.** Turn Bluetooth off on the phone —
  quitting the VGC app is not enough, phones keep the bond and reconnect.

## Verified working

- Reading channels back off the radio.
- Writing channels — 31 written successfully in one pass, 2026-08-23.
- Device info, including the capacity fields.
- Owner report, 2026-08-24: the broader programmer works against this radio,
  including multi-region operation. An incorrect region was accidentally
  overwritten, which confirms the write path and prompted typed destination
  confirmations plus automatic pre-write backups.

## APRS: two field-confirmed gotchas (2026-09-05, Greer)

- **`Digital Channel` decides where packets transmit, and nothing on the APRS
  page reflects it.** Set at `Menu -> General Settings -> Digital Mode ->
  Digital Channel`; the picker shows each candidate's frequency as you scroll.
  Both of this station's VR-N76s shipped pointing at an unrelated 2 m simplex
  slot -- 147.580 on Kristin's, 147.500 on Jason's -- so both beaconed on
  schedule, with a valid APRS config, onto a frequency nobody monitors. The
  radio gives no indication anything is wrong. Check this first, always.
- **The Digital Channel is a third receiver.** It is monitored continuously in
  the background regardless of what A and B are tuned to, and its audio goes to
  the speaker. Retuning A and B does not silence it. The cure is the
  **per-channel mute bit** -- `RfCh.mute`, bit 20 of the flag block, exposed on
  the radio in its own channel editor and now in the browser programmer's
  channel editor as **Speaker: Audible/Muted**. In the channel library it comes
  from a `[MUTE]` tag in the CSV comment. Do not disable Digital Mode to get
  quiet: that is the same switch that generates the beacon.

## VHF repeater work: field-confirmed (2026-09-06, Greer)

Worked `146.700 − / 141.3` (K7EAR, EAARS via Greens Peak, ~8.7 mi across one
8,875 ft ridge) from Rolfe C. Hoyer CG site 066 `34.03602, -109.45725` with no
trouble at all, on the stock antenna. Same result on the TD-H3 alongside it.
This is the radio doing ordinary repeater work well after a codeplug rebuild
from n7wgp.com — worth recording because everything else in this file is about
the programming path, not on-air performance. Path analysis and the numbers
behind the prediction: [`../../Hoyer-Greer-Path-Analysis.md`](../../Hoyer-Greer-Path-Analysis.md).

## Verified failing

- Writing to any slot ≥ `channel_count` returns `INVALID_PARAMETER` per
  channel. The app now checks capacity first.

## Still needs an exact result recorded

- StatusExt fields by firmware: RSSI, current region and upper channel bits.
- APRS path read/write/read, raw TNC transmit fragmentation, and group-backup
  restore from the 2026-08-24 safety pass.
- DMR: this radio reports `support_dmr` false, so the plain 25-byte `RfCh`
  layout applies.

## Other capabilities not yet exploited

KISS TNC, APRS beaconing, satellite tracking with Doppler correction. An app
can drive satellite mode with `SET_SATELLITE_INFO` (77) and `FREQ_MODE_SET_PAR`
(35), documented by HTCommander and not implemented here. HTCommander found
that retuning every second interrupts received Bluetooth audio. The satellite
feature is the reason this radio is the right one for the campground work in
`../00-README.md` — it just needs a directional antenna.
