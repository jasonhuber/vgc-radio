/* Verifies the bit-level codec in vgc-programmer.html against the layout in
   benlink's rf_ch.py / message.py. Pure logic -- no radio, no DOM.
   Run: node test-codec.mjs                                          */
import { readFileSync } from "node:fs";

// Pull the DOM-free protocol section straight out of the page so the
// test can never drift from the code that actually ships.
const html = readFileSync(new URL("./vgc-programmer.html", import.meta.url), "utf8");
const start = html.indexOf('const SVC   =');
const end   = html.indexOf('/* ============================================================\n   BLE transport');
if (start < 0 || end < 0) throw new Error("could not locate protocol section");
const src = html.slice(start, end);
const mod = await import("data:text/javascript," + encodeURIComponent(
  src + "\nexport { BitW, BitR, decodeRfCh, encodeRfCh, buildMessage, parseMessage," +
        " subAudioDecode, subAudioEncode, toneToText, toneFromText, powerFromCsv, CMD," +
        " decodeBssSettings, encodeBssSettings, BSS_BYTES, BSS_EXT_BYTES," +
        " encodeTncFragment, decodeTncFragment, decodeSettings, SETTINGS_BYTES };"
));

let pass = 0, fail = 0;
const eq = (got, want, label) => {
  const g = JSON.stringify(got), w = JSON.stringify(want);
  if (g === w) { pass++; console.log(`  ok   ${label}`); }
  else { fail++; console.log(`  FAIL ${label}\n         got  ${g}\n         want ${w}`); }
};
const hex = u8 => Array.from(u8).map(b => b.toString(16).padStart(2, "0")).join(" ");

console.log("\n— message framing —");
// group=2 (u16) | is_reply=0 (1b) | cmd=13 (15b) | channel_id=0 (u8)
const readCh0 = mod.buildMessage(mod.CMD.READ_RF_CH, w => w.int(0, 8));
eq(hex(readCh0), "00 02 00 0d 00", "READ_RF_CH ch0 encodes to 5 bytes");
const readCh7 = mod.buildMessage(mod.CMD.READ_RF_CH, w => w.int(7, 8));
eq(hex(readCh7), "00 02 00 0d 07", "READ_RF_CH ch7");
const info = mod.buildMessage(mod.CMD.GET_DEV_INFO, w => w.int(3, 8));
eq(hex(info), "00 02 00 04 03", "GET_DEV_INFO body literal 3");
eq(hex(mod.buildMessage(mod.CMD.GET_APRS_PATH)), "00 02 00 48", "GET_APRS_PATH has no request body");

// a synthetic reply: group=2, is_reply=1, cmd=13  -> byte2 bit7 set
const replyHdr = new Uint8Array([0x00, 0x02, 0x80, 0x0d, 0x00]);
const pm = mod.parseMessage(replyHdr);
eq([pm.group, pm.isReply, pm.command], [2, true, 13], "reply header parses is_reply=1");

console.log("\n— TNC fragmentation —");
const tf = mod.encodeTncFragment({ final:true, fragmentId:2,
  data:new Uint8Array([0x41,0x42,0x43]), channelId:7 });
eq(hex(tf), "c2 41 42 43 07", "final TNC fragment with channel id");
const tback = mod.decodeTncFragment(new mod.BitR(tf));
eq({final:tback.final,fragmentId:tback.fragmentId,data:[...tback.data],channelId:tback.channelId},
   {final:true,fragmentId:2,data:[65,66,67],channelId:7}, "TNC fragment round-trip");

console.log("\n— sub-audio (CTCSS / DCS) —");
eq(mod.subAudioEncode({ ctcss: 88.5 }), 8850, "CTCSS 88.5 -> 8850");
eq(mod.subAudioEncode({ ctcss: 100.0 }), 10000, "CTCSS 100.0 -> 10000");
eq(mod.subAudioEncode({ dcs: 23 }), 23, "DCS 023 -> 23");
eq(mod.subAudioEncode(null), 0, "none -> 0");
eq(mod.subAudioDecode(8850), { ctcss: 88.5 }, "8850 -> CTCSS 88.5");
eq(mod.subAudioDecode(23), { dcs: 23 }, "23 -> DCS 023");
eq(mod.subAudioDecode(0), null, "0 -> none");
eq(mod.toneToText({ dcs: 23 }), "D023", "DCS renders as D023");
eq(mod.toneToText({ ctcss: 162.2 }), "162.2", "CTCSS renders as 162.2");
eq(mod.toneFromText("D023"), { dcs: 23 }, "parse D023");
eq(mod.toneFromText("88.5"), { ctcss: 88.5 }, "parse 88.5");
eq(mod.toneFromText(""), null, "parse empty -> none");

console.log("\n— RfCh round-trip —");
// Real case from the station notes: K7AWW Young 145.11, DCS 023 (NOT CTCSS).
const ch = {
  channel_id: 3, tx_mod: 0, tx_freq: 144.510, rx_mod: 0, rx_freq: 145.110,
  tx_sub_audio: { dcs: 23 }, rx_sub_audio: { dcs: 23 },
  scan: true, tx_at_max_power: true, talk_around: false, bandwidth: 1,
  pre_de_emph_bypass: false, sign: false, tx_at_med_power: false,
  tx_disable: false, fixed_freq: false, fixed_bandwidth: false,
  fixed_tx_power: false, mute: false, name: "K7AWW Yng"
};
const w = new mod.BitW();
mod.encodeRfCh(ch, w);
const bytes = w.bytes();
eq(bytes.length, 25, "RfCh encodes to exactly 25 bytes (200 bits)");
console.log(`       raw: ${hex(bytes)}`);

const back = mod.decodeRfCh(new mod.BitR(bytes));
for (const k of Object.keys(ch)) {
  if (k === "name") { eq(back.name, ch.name, "field name"); continue; }
  eq(back[k], ch[k], `field ${k}`);
}

console.log("\n— 30-bit frequency precision —");
for (const f of [144.0, 146.82, 147.995, 440.0, 449.425, 446.600]) {
  const w2 = new mod.BitW();
  mod.encodeRfCh({ ...ch, rx_freq: f, tx_freq: f }, w2);
  const d = mod.decodeRfCh(new mod.BitR(w2.bytes()));
  eq(d.rx_freq, f, `${f} MHz survives 30-bit Hz round-trip`);
}

console.log("\n— name field —");
const w3 = new mod.BitW();
mod.encodeRfCh({ ...ch, name: "0123456789ABC" }, w3);   // over-long
eq(mod.decodeRfCh(new mod.BitR(w3.bytes())).name, "0123456789", "name truncates to 10 chars");
const w4 = new mod.BitW();
mod.encodeRfCh({ ...ch, name: "" }, w4);
eq(mod.decodeRfCh(new mod.BitR(w4.bytes())).name, "", "empty name round-trips");

console.log("\n— CHIRP Power column —");
// The master list uses wattage strings, not CHIRP's words. Both must work.
eq(mod.powerFromCsv("8.0W"), "high", '"8.0W" -> high (master list format)');
eq(mod.powerFromCsv("5W"), "high", '"5W" -> high');
eq(mod.powerFromCsv("2.0W"), "med", '"2.0W" -> med');
eq(mod.powerFromCsv("0.5W"), "low", '"0.5W" -> low (FRS cap)');
eq(mod.powerFromCsv("High"), "high", '"High" -> high');
eq(mod.powerFromCsv("Mid"), "med", '"Mid" -> med');
eq(mod.powerFromCsv("Low"), "low", '"Low" -> low');
eq(mod.powerFromCsv(""), "high", "empty -> high");

console.log("\n— CSV row math, against real master-list rows —");
// Mirrors the duplex/offset/tone conversion done by importCsv().
const conv = (freq, duplex, offset, tone, rTone, dtcs) => {
  const rx = parseFloat(freq), off = parseFloat(offset) || 0;
  let tx = rx;
  if (duplex === "+") tx = rx + off;
  else if (duplex === "-") tx = rx - off;
  let txt = null, rxt = null;
  const tm = (tone || "").toUpperCase();
  if (tm === "TONE") txt = { ctcss: parseFloat(rTone) };
  else if (tm === "DTCS") { const d = parseInt(dtcs, 10); txt = { dcs: d }; rxt = { dcs: d }; }
  return { tx: +tx.toFixed(6), txt, rxt };
};
// row 0: 2m Natl simplex
eq(conv("146.52", "", "0", "", "88.5", "023"),
   { tx: 146.52, txt: null, rxt: null }, "ch0 146.52 simplex, no tone");
// row 2: W7NAZ 447.475 -5 MHz, CTCSS 88.5 TX only
eq(conv("447.475", "-", "5", "Tone", "88.5", "023"),
   { tx: 442.475, txt: { ctcss: 88.5 }, rxt: null }, "ch2 W7NAZ -> TX 442.475, CTCSS 88.5");
// row 3: K7AWW 145.11 -0.6 MHz, DCS 023 -- the one that would never key as CTCSS
eq(conv("145.11", "-", "0.6", "DTCS", "88.5", "023"),
   { tx: 144.51, txt: { dcs: 23 }, rxt: { dcs: 23 } }, "ch3 K7AWW -> TX 144.51, DCS 023 (not CTCSS)");
// row 99: K0NL 449.425 -5 MHz, CTCSS 100.0
eq(conv("449.425", "-", "5", "Tone", "100.0", "023"),
   { tx: 444.425, txt: { ctcss: 100 }, rxt: null }, "ch99 K0NL -> TX 444.425, CTCSS 100.0");

console.log("\n— BssSettings (APRS/BSS) round-trip —");
const bss = {
  max_fwd_times: 3, time_to_live: 7,
  ptt_release_send_location: true, ptt_release_send_id_info: false,
  ptt_release_send_bss_user_id: true, should_share_location: true,
  send_pwr_voltage: false, packet_format: 1, allow_position_check: true,
  aprs_ssid: 9, location_share_interval: 12,   // -> 120 seconds
  bss_user_id_lower: 305419896,
  ptt_release_id_info: "N7WGP HT", beacon_message: "N7WGP Chandler AZ",
  aprs_symbol: "/k", aprs_callsign: "n7wgp"
};
const wb = new mod.BitW();
mod.encodeBssSettings(bss, wb);
const bssBytes = wb.bytes();
eq(bssBytes.length, mod.BSS_BYTES, "BssSettings encodes to 46 bytes (368 bits)");
const bssBack = mod.decodeBssSettings(new mod.BitR(bssBytes), false);
eq(bssBack.aprs_callsign, "N7WGP", "callsign upper-cased on encode");
for (const k of Object.keys(bss)) {
  if (k === "aprs_callsign") continue;   // case-folded above
  eq(bssBack[k], bss[k], `BssSettings field ${k}`);
}

const bssExt = { ...bss, _extended: true, bss_user_id_upper: 2018915346 };
const wbe = new mod.BitW();
mod.encodeBssSettings(bssExt, wbe);
const bssExtBytes = wbe.bytes();
eq(bssExtBytes.length, mod.BSS_EXT_BYTES, "BssSettingsExt encodes to 50 bytes (400 bits)");
const bssExtBack = mod.decodeBssSettings(new mod.BitR(bssExtBytes), true);
eq(bssExtBack.bss_user_id_upper, bssExt.bss_user_id_upper, "BssSettingsExt field bss_user_id_upper");

console.log("\n— Settings (read-only) —");
// Reference bytes produced by benlink 0.1.1 Settings(...).to_bytes() with
// channel_a = 1<<4|7, channel_b = 3, double_channel = 2, squelch 5,
// auto_share_loc_ch = 12, vfo freqs 440375000 / 146520000.
const setBytes = new Uint8Array("7365a931adcd4ed5ab10a7681a3f96d808bbb7c0".match(/../g).map(h => parseInt(h, 16)));
eq(setBytes.length, mod.SETTINGS_BYTES, "Settings is 20 bytes (160 bits)");
const sb = mod.decodeSettings(new mod.BitR(setBytes));
eq([sb.channel_a, sb.channel_b], [23, 3], "Settings channel_a/b rejoin upper<<4|lower");
eq([sb.scan, sb.double_channel, sb.squelch_level], [false, 2, 5], "Settings scan / dual watch / squelch");
eq([sb.mic_gain, sb.tx_hold_time, sb.tx_time_limit, sb.screen_timeout, sb.time_offset],
   [4, 9, 17, 21, 45], "Settings mid-record ints");
eq([sb.ptt_lock, sb.ch_data_lock, sb.imperial_unit, sb.dis_digital_mute], [true, true, true, true],
   "Settings late booleans");
eq(sb.auto_share_loc_ch, 12, "Settings auto_share_loc_ch maps n -> n-1");
eq([sb.wx_mode, sb.noaa_ch, sb.vfo1_tx_power_x, sb.vfo2_tx_power_x], [2, 9, 3, 1], "Settings wx/noaa/vfo power");
eq([sb.vfo1_mod_freq_x, sb.vfo2_mod_freq_x], [440375000, 146520000], "Settings VFO frequencies (32-bit tail)");

console.log("\n— group switching —");
{
  /* Runs the page's own request/setRegion/getHtStatus/writeGroup against a fake
     radio. mode: ok | refuse | silent-moves | silent-stuck | same-refused |
     no-status | drop */
  const cut = (a, b) => {
    const i = html.indexOf(a), j = html.indexOf(b, i);
    if (i < 0 || j < 0) throw new Error(`could not locate ${a}`);
    return html.slice(i, j);
  };
  const code = src + cut("let gattChain =", "/* ---------- group (region) names") +
    cut("function decodeStatus(", "async function getBattery") +
    cut("async function writeChannel(", "/* ----") +
    cut("async function writeGroup(", "/* ====") + `
    const showRaw = () => false, log = () => {}, renderLive = () => {}, covSample = () => {};
    const document = { getElementById: () => ({ classList:{ add(){}, remove(){} } }) };
    const GROUPS = () => 6, onRadio = new Map(), groupSlots = () => [1], libById = () => chan;
    const toRadio = c => c;
    let chan;
    let asked = 0, answer = true; const confirm = () => { asked++; return answer; };
    export async function trial(mode, start, target, fw = [259, 147], say = true){
      devInfo = fw && { product_id:fw[0], soft_ver:fw[1] }; answer = say; asked = 0;
      chan = decodeRfCh(new BitR(new Uint8Array(25)));
      const sent = []; let region = start;
      globalThis.radio = { connected:true, pending:new Map(), chWrite:{ async writeValueWithResponse(b){
        const cmd = ((b[2] & 0x7f) << 8) | b[3]; sent.push(cmd);
        const reply = (...body) => setTimeout(() => {
          const p = radio.pending.get(cmd); if (!p) return;
          radio.pending.delete(cmd); p.resolve(parseMessage(new Uint8Array([0, 2, 0x80, cmd, ...body])));
        }, 1);
        if (cmd === CMD.SET_REGION){
          if (mode === "drop"){ radio.connected = false;
            setTimeout(() => radio.pending.forEach(p => p.reject(new Error("disconnected"))), 1); return; }
          if (mode === "ok" || mode === "silent-moves") region = b[4];
          if (mode === "ok") reply(0);
          if (mode === "refuse" || mode === "same-refused" || mode === "no-status") reply(5);
        } else if (cmd === CMD.GET_HT_STATUS){
          if (mode === "no-status") reply(0, 0x84, 0x01);
          else reply(0, 0x84, 0x01, region >> 2, (region & 3) << 6);
        } else if (cmd === CMD.WRITE_RF_CH) reply(0, 0);
      } } };
      const r = await writeGroup(target, { confirmFirst:false, skipBackup:true, clearRest:false });
      return { wrote: sent.filter(c => c === CMD.WRITE_RF_CH).length, why: r.aborted || "", asked };
    }`;
  const { trial } = await import("data:text/javascript," + encodeURIComponent(code));
  const run = async (mode, start, target) => { const t = await trial(mode, start, target); return [t.wrote, t.why]; };
  const F = "group switch failed: ";
  eq(await run("ok", 1, 0), [1, ""], "success reply -> group is written");
  eq(await run("refuse", 1, 0), [0, F + "group 1 not confirmed: radio answered INVALID_PARAMETER, still on group 2"],
     "refused switch -> nothing written");
  eq(await run("same-refused", 2, 2), [1, ""], "non-success but already on that group -> written");
  eq(await run("silent-moves", 1, 3), [1, ""], "no reply, status confirms the move -> written");
  eq(await run("silent-stuck", 1, 0), [0, F + "group 1 not confirmed: radio did not answer, still on group 2"],
     "no reply, radio did not move -> nothing written");
  eq(await run("no-status", 1, 0), [0, F + "group 1 not confirmed: radio answered INVALID_PARAMETER, current group unknown"],
     "refused, status has no group field -> nothing written");
  eq(await run("drop", 1, 0), [0, F + "disconnected"], "link drops during the switch -> nothing written");

  console.log("\n— firmware check —");
  const fw = async (v, say) => { const t = await trial("ok", 1, 0, v, say); return [t.wrote, t.asked, t.why]; };
  const no = "firmware not tested";
  eq(await fw([259, 147], false), [1, 0, ""], "VR-N76 0.9.3 writes without asking");
  eq(await fw([259, 150], false), [0, 1, no], "0.9.6 declined -> nothing written");
  eq(await fw([259, 150], true),  [1, 1, ""], "0.9.6 accepted -> written");
  eq(await fw([259, 150], false), [1, 0, ""], "accepted version is not asked about again");
  eq(await fw([259, 151], false), [0, 1, no], "a different version asks again");
  eq(await fw([258, 147], false), [0, 1, no], "same version on another model asks");
  eq(await fw(null, false), [0, 1, no], "device info never read -> asks");
}

console.log("\n— group count too low —");
{
  /* The page thinks there is one group. Each group's channels sit on their own
     frequency (146 + group), so a mislabeled backup shows. mode: ok | refuse |
     ack-stuck | no-status | single | single-refused | refuse-second */
  const cut = (a, b) => {
    const i = html.indexOf(a), j = html.indexOf(b, i);
    if (i < 0 || j < 0) throw new Error(`could not locate ${a}`);
    return html.slice(i, j);
  };
  const code = src + cut("let gattChain =", "async function writeRegionName") +
    cut("function decodeStatus(", "async function getBattery") +
    cut("async function readChannel(", "/* ---------- APRS / BSS settings panel") +
    cut("/* Reads the group the radio is on now", "/* Read-only full backup.") +
    cut("async function readAll(", "/* ====") +
    cut('document.getElementById("btnWriteOne").onclick', 'document.getElementById("btnExport")') + `
    const showRaw = () => false, log = () => {}, renderLive = () => {}, covSample = () => {};
    const renderRows = () => {}, renderLayout = () => {}, saveRadioBackups = () => {};
    const prompt = () => "WRITE 1:1", editorToChannel = () => chan;
    const GROUPS = () => 1, SLOTS = () => 2, onRadio = new Map(), curGroup = 0;
    const groupSlots = () => [1, null], libById = () => chan, toRadio = c => c;
    let radioBackups = [], chan;
    export async function trial(how, mode, start, count = 1){
      let region = start, sets = 0; const wrote = [];
      radioBackups = []; onRadio.clear(); chan = { ...decodeRfCh(new BitR(new Uint8Array(25))), rx_freq:440, tx_freq:440 };
      devInfo = { product_id:259, soft_ver:147, channel_count:2, region_count:count };
      globalThis.radio = { connected:true, pending:new Map(), chWrite:{ async writeValueWithResponse(b){
        const cmd = ((b[2] & 0x7f) << 8) | b[3];
        const reply = (...body) => setTimeout(() => { const p = radio.pending.get(cmd); if (!p) return;
          radio.pending.delete(cmd); p.resolve(parseMessage(new Uint8Array([0, 2, 0x80, cmd, ...body]))); }, 0);
        if (cmd === CMD.SET_REGION){
          sets++;
          if (mode === "single") return reply(1);
          if (mode === "refuse" || mode === "single-refused") return reply(5);
          if (mode === "refuse-second" && sets > 1){ region = 1; return reply(5); }
          if (mode !== "ack-stuck") region = b[4];
          reply(0);
        }
        else if (cmd === CMD.GET_HT_STATUS){
          if (/^single|no-status/.test(mode)) reply(0, 0x84, 0x01);
          else reply(0, 0x84, 0x01, region >> 2, (region & 3) << 6);
        }
        else if (cmd === CMD.READ_REGION_NAME) reply(0, b[4], 71);
        else if (cmd === CMD.READ_RF_CH){
          const w = new BitW(); encodeRfCh({ ...chan, channel_id:b[4], rx_freq:146 + region, tx_freq:146 + region }, w);
          reply(0, ...w.bytes());
        }
        else if (cmd === CMD.WRITE_RF_CH){ wrote.push(region + 1); reply(0, b[4]); }
      } } };
      let why = "";
      if (how === "one") await document.getElementById("btnWriteOne").onclick();
      else if (how === "read") await readAll();
      else if (how === "readOne") await document.getElementById("btnReadOne").onclick();
      else why = (await writeGroup(0, { confirmFirst:false, skipBackup:how === "skip", clearRest:false })).aborted || "";
      return { out:[wrote.join(), radioBackups.map(b => (b.group+1) + "@" + b.channels[0].rx_freq).join()], why,
               read:onRadio.get(0)?.get(0)?.rx_freq ?? null };
    }`;
  const els = {};
  globalThis.document = { getElementById: id => els[id] ||= { value:"0", classList:{ add(){}, remove(){} } } };
  const { trial } = await import("data:text/javascript," + encodeURIComponent(code));
  const out = async (...a) => (await trial(...a)).out;
  eq(await out("group", "ok", 1), ["1", "1@146"], "wrong group active -> switched before the backup and the write");
  eq(await out("skip", "ok", 1), ["1", ""], "same without a backup");
  eq(await out("one", "ok", 1), ["1", "1@146"], "one-slot write switches first");
  eq(await out("group", "ok", 0), ["1", "1@146"], "already on the right group -> backed up and written");
  for (const [mode, label] of [["refuse", "refused switch"], ["ack-stuck", "success reply but status unchanged"],
                               ["no-status", "success reply but status has no group"]]){
    eq(await out("group", mode, 1), ["", ""], `${label} -> no backup, no write`);
    eq(await out("skip", mode, 1), ["", ""], `${label}, backup skipped -> no write`);
    eq(await out("one", mode, 1), ["", ""], `${label}, one slot -> no backup, no write`);
  }
  eq((await trial("skip", "ack-stuck", 1)).why,
     "group switch failed: group 1 not confirmed: radio answered SUCCESS, still on group 2", "the error names the active group");
  eq(await out("group", "refuse-second", 1), ["", "1@146"], "group moves after the backup -> backup kept, no write");
  eq(await out("group", "single", 0), ["1", "1@146"], "single bank (SET_REGION not supported) still backs up and writes");
  eq(await out("group", "single", 0, 6), ["", ""], "not supported but the radio reports 6 groups -> no write");
  eq(await out("group", "single-refused", 0), ["", ""], "count of 1 alone does not prove a single bank");
  const rd = async (...a) => (await trial(...a)).read;
  eq([await rd("read", "ok", 1), await rd("readOne", "ok", 1)], [146, 146], "reads switch to group 1 first");
  eq([await rd("read", "refuse", 1), await rd("readOne", "refuse", 1)], [null, null], "reads store nothing from the wrong group");
  eq(await rd("read", "single", 0), 146, "single bank still reads");
}

console.log("\n— full backup —");
{
  const cut = (a, b) => { const i = html.indexOf(a); return html.slice(i, html.indexOf(b, i)); };
  const code = src + cut("let gattChain =", "/* ---------- group (region) names") +
    cut("const REGION_NAME_BYTES", "async function writeRegionName") +
    cut("function decodeStatus(", "async function getBattery") +
    cut("async function readChannel(", "async function writeChannel(") +
    cut("/* Reads the group the radio is on now", "/* Restores only the slots") + `
    const showRaw = () => false, log = () => {}, renderLive = () => {}, covSample = () => {}, cov = {};
    const document = { getElementById: () => ({ classList:{ add(){}, remove(){} } }) };
    const GROUPS = () => 1, SLOTS = () => 4;      // deliberately too low
    let radioBackups = [], saved = 0, downloaded = 0;
    const saveRadioBackups = () => { saved = radioBackups.length; };
    const downloadBackups = l => { downloaded = l.length; };
    export async function full(failAt){
      let region = 1, writes = 0; devInfo = { product_id:259, soft_ver:147, channel_count:4, region_count:1 };
      globalThis.radio = { connected:true, pending:new Map(), chWrite:{ async writeValueWithResponse(b){
        const cmd = ((b[2] & 0x7f) << 8) | b[3];
        const reply = (...body) => setTimeout(() => { const p = radio.pending.get(cmd);
          radio.pending.delete(cmd); p.resolve(parseMessage(new Uint8Array([0, 2, 0x80, cmd, ...body]))); }, 0);
        if (cmd === CMD.SET_REGION){ if (b[4] < 6){ region = b[4]; reply(0); } else reply(5); }
        else if (cmd === CMD.GET_HT_STATUS) reply(0, 0x84, 0x01, region >> 2, (region & 3) << 6);
        else if (cmd === CMD.READ_REGION_NAME) reply(0, b[4], 71, 49 + b[4]);
        else if (cmd === CMD.READ_RF_CH){
          if (failAt === region) return reply(6);
          const w = new BitW(); encodeRfCh({ ...decodeRfCh(new BitR(new Uint8Array(25))),
            channel_id:b[4], rx_freq:146 + region, tx_freq:146 + region }, w);
          reply(0, ...w.bytes());
        } else { writes++; reply(0); }
      } } };
      let err = ""; try { await backupAllGroups(); } catch(e){ err = e.message; }
      return { saved, downloaded, home:region, writes, err,
               names: radioBackups.map(b => b.groupName).join(), freqs: radioBackups.map(b => b.channels[3].rx_freq).join() };
    }`;
  const { full } = await import("data:text/javascript," + encodeURIComponent(code));
  const bad = await full(4);
  eq([/^ch 0/.test(bad.err), bad.saved, bad.downloaded, bad.home], [true, 0, 0, 1], "a failed read saves nothing and returns to the first group");
  const good = await full(-1);
  eq([good.err, good.saved, good.downloaded], ["", 6, 6], "finds all 6 groups when the radio under-reports them");
  eq([good.names, good.freqs], ["G1,G2,G3,G4,G5,G6", "146,147,148,149,150,151"], "each group holds its own name and channels");
  eq([good.home, good.writes], [1, 0], "writes nothing and returns to the starting group");
}

console.log("\n— restore from a file —");
{
  const cut = (a, b) => { const i = html.indexOf(a); return html.slice(i, html.indexOf(b, i)); };
  const code = src + cut("let gattChain =", "async function readAllRegionNames(") +
    cut("function decodeStatus(", "async function getBattery") +
    cut("async function readChannel(", "/* ---------- APRS / BSS settings panel") +
    cut("const latestRadioBackup =", "function confirmGroupDestination(") +
    cut("/* Reads the group the radio is on now", "function downloadBackups(") + `
    const showRaw = () => false, log = () => {}, renderLive = () => {}, covSample = () => {}, cov = {};
    const renderRows = () => {}, renderLayout = () => {}, readAll = async () => {};
    const document = { getElementById: () => ({ classList:{ add(){}, remove(){} } }) };
    const GROUPS = () => 1, SLOTS = () => 4;      // radio under-reports its groups
    let radioBackups = [], curGroup = 2, typed = "RESTORE 3", asked = "";
    const saveRadioBackups = () => {}, prompt = t => { asked = t; return typed; };
    const blank = () => decodeRfCh(new BitR(new Uint8Array(25)));
    export const ch = (i, f, more) => ({ ...blank(), channel_id:i, rx_freq:f, tx_freq:f, ...more });
    export const load = (t, n = "b.json") => { loadBackupFile(t, n); return [...restoreFrom.keys()].join(); };
    export const pending = () => restoreFrom.has(2);
    export const picked = () => restoreSource(2)?.channels[0].rx_freq;
    export async function restore(mem, { say = "RESTORE 3", refuse = -1, garble = -1, drop = -1 } = {}){
      let region = 1; const wrote = []; typed = say; radioBackups = [];
      devInfo = { product_id:259, soft_ver:147, channel_count:4, region_count:1 };
      globalThis.radio = { connected:true, pending:new Map(), chWrite:{ async writeValueWithResponse(b){
        const cmd = ((b[2] & 0x7f) << 8) | b[3];
        const reply = (...body) => setTimeout(() => { const p = radio.pending.get(cmd);
          radio.pending.delete(cmd); p.resolve(parseMessage(new Uint8Array([0, 2, 0x80, cmd, ...body]))); }, 0);
        const enc = c => { const w = new BitW(); encodeRfCh(c, w); return w.bytes(); };
        if (cmd === CMD.SET_REGION){ region = b[4]; reply(0); }
        else if (cmd === CMD.GET_HT_STATUS) reply(0, 0x84, 0x01, region >> 2, (region & 3) << 6);
        else if (cmd === CMD.READ_REGION_NAME) reply(0, b[4], 79, 76, 68);
        else if (cmd === CMD.WRITE_REGION_NAME){ wrote.push("name" + (b[4]+1)); reply(0); }
        else if (cmd === CMD.READ_RF_CH) reply(0, ...enc(mem[b[4]]));
        else if (cmd === CMD.WRITE_RF_CH){
          const c = decodeRfCh(new BitR(b.slice(4)));
          if (c.channel_id === drop){ radio.connected = false; throw new Error("disconnected"); }
          if (c.channel_id === refuse) return reply(5, c.channel_id);
          wrote.push((region+1) + ":" + c.channel_id);
          mem[c.channel_id] = c.channel_id === garble ? { ...c, tx_freq:c.tx_freq + 1 } : c;
          reply(0, c.channel_id);
        }
      } } };
      let r = null, err = ""; try { r = await restoreRadioGroup(); } catch(e){ err = e.message; }
      return { r, err, wrote: wrote.join(), asked };
    }`;
  const M = await import("data:text/javascript," + encodeURIComponent(code));
  const good = [M.ch(0, 146.52, { name:"SIMPLEX", tx_sub_audio:{ ctcss:100 } }), M.ch(1, 147.24, { tx_sub_audio:{ dcs:23 } }),
                M.ch(2, 0), M.ch(3, 446)];
  const bk = (o = {}) => ({ version:1, id:1, time:"2026-12-23T10:00:00.000Z", reason:"Full backup", device:"VR-N76",
                            product:259, firmware:147, group:2, groupName:"NEW", groupNameRead:true, channels:good, ...o });
  const file = (...b) => JSON.stringify({ exported:"x", backups:b });
  const radioNow = () => [M.ch(0, 146.52, { name:"SIMPLEX", tx_sub_audio:{ ctcss:100 } }), M.ch(1, 145), M.ch(2, 144), M.ch(3, 446)];
  const reject = t => { try { M.load(t); return "loaded"; } catch(e){ return e.message; } };

  eq(M.load(file(bk({ group:0 }), bk())), "0,2", "a good file loads every group");
  eq([reject("nope"), reject("{}"), reject(file(bk({ version:2 })))],
     ["not a valid JSON file", "no group backups in this file", "backup 1: unknown format version"], "wrong files are rejected");
  const dmg = c => reject(file(bk({ channels:[c, ...good.slice(1)] })));
  const D = "backup 1: group 3 slot 1 is damaged";
  eq([dmg(null), dmg({ ...good[0], rx_freq:"146.52" }), dmg({ ...good[0], rx_freq:5000 }), dmg({ ...good[0], tx_disable:undefined }),
      dmg({ ...good[0], name:"ELEVEN CHARS" }), dmg({ ...good[0], channel_id:1 }), dmg({ ...good[0], tx_sub_audio:{ ctcss:5 } })],
     Array(7).fill(D), "damaged channels are rejected");
  eq(M.picked(), 146.52, "a rejected file leaves the loaded one in place");
  M.load(file(bk({ time:"2026-12-23T12:00:00Z", channels:[M.ch(0, 150)] }), bk()));
  eq(M.picked(), 150, "newest copy of a group wins");

  M.load(file(bk()));
  let t = await M.restore(radioNow(), { say:"no" });
  eq([t.wrote, t.r, /file b\.json/.test(t.asked)], ["", null, true], "prompt names the file; declining writes nothing");
  t = await M.restore(radioNow(), { refuse:2 });
  eq([t.wrote, t.r], ["3:1,name3", { ok:1, same:2, bad:[3] }], "a refused slot is reported and the rest continue");
  t = await M.restore(radioNow(), { garble:1 });
  eq(t.r?.bad, [2], "a slot that reads back differently is reported");
  t = await M.restore(radioNow(), { drop:1 });
  eq([/link dropped at slot 2/.test(t.err), M.pending()], [true, true], "a dropped link keeps the backup selected");
  const mem = radioNow();
  t = await M.restore(mem);
  eq([t.wrote, t.r, M.pending()], ["3:1,3:2,name3", { ok:2, same:2, bad:[] }, false], "only changed slots are written, to the right group");
  eq(JSON.stringify(mem), JSON.stringify(good), "the group matches the file afterwards");
  M.load(file(bk({ product:260 })));
  t = await M.restore(radioNow());
  eq([t.wrote, t.err], ["", "backup is from product 260, this radio is product 259"], "another model's backup is refused");
  M.load(file(bk({ channels:[0,1,2,3,4].map(i => M.ch(i, 146)) })));
  t = await M.restore(radioNow());
  eq([t.wrote, t.err], ["", "backup has 5 slots but this radio has 4"], "a backup with too many slots is refused");
}

console.log(`\n${pass} passed, ${fail} failed\n`);
process.exit(fail ? 1 : 0);
