#!/usr/bin/env node
// Plays the cookie company owner's phone day (cookie-sim.mjs phoneDay) on the Pixel 4a emulator, so Kapp sees it as
// real calls and texts: saves the named contacts, sets Kapp's business settings, then sends every SMS and call.
//   node pixel4a/sim/cookie-phone.mjs [--serial emulator-5554] [--capacity 600] [--reserve 450] [--team "C&C"] [--settings-only]
// reserve: packets a day the outlet sells itself (300 visitors × 1.5 packets, from cookie-sim.mjs), kept back from bulk orders.
// Emulator only: `adb emu` does not exist on a real phone, and this script refuses any serial that is not an emulator.
import { execFileSync } from "node:child_process";
import { homedir } from "node:os";
import { phoneDay } from "./cookie-sim.mjs";

const args = process.argv.slice(2); const opt = (k, d) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : d; };
const serial = opt("--serial", "emulator-5554");
if (!serial.startsWith("emulator-")) { console.error("cookie-phone.mjs only drives an emulator"); process.exit(1); }
const ADB = `${homedir()}/Library/Android/sdk/platform-tools/adb`;
const adb = (...a) => execFileSync(ADB, ["-s", serial, ...a], { encoding: "utf8" });
const sh = (cmd) => adb("shell", cmd);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const q = (s) => `'${String(s).replace(/'/g, `'\\''`)}'`;

const day = phoneDay();

// 1. contacts for everyone with a name (the bakery owner would have them saved)
const have = sh("content query --uri content://com.android.contacts/data/phones --projection data1").split("\n").map((l) => l.match(/data1=([\d+ ]+)/)?.[1]?.replace(/\D/g, "").slice(-10)).filter(Boolean);
for (const p of [...new Map(day.filter((e) => e.name).map((e) => [e.from, e.name])).entries()]) {
  const [num, name] = p; if (have.includes(num)) continue;
  sh("content insert --uri content://com.android.contacts/raw_contacts --bind account_type:n: --bind account_name:n:");
  const id = sh("content query --uri content://com.android.contacts/raw_contacts --projection _id --sort '_id DESC'").match(/_id=(\d+)/)[1];
  sh(`content insert --uri content://com.android.contacts/data --bind raw_contact_id:i:${id} --bind mimetype:s:vnd.android.cursor.item/name --bind data1:s:${q(name)}`);
  sh(`content insert --uri content://com.android.contacts/data --bind raw_contact_id:i:${id} --bind mimetype:s:vnd.android.cursor.item/phone_v2 --bind data1:s:${num} --bind data2:i:2`);
  console.log(`contact: ${name} ${num}`);
}

// 2. Kapp's business settings: staff are tagged "C&C" in their contact names; the kitchen makes 600 packets a day
const pkg = "ai.nodwell.kapp";
const prefsPath = "shared_prefs/jolly.xml";
let xml = ""; try { xml = adb("shell", `run-as ${pkg} cat ${prefsPath}`); } catch {}
if (!xml.includes("<map")) xml = "<?xml version='1.0' encoding='utf-8' standalone='yes' ?>\n<map>\n</map>\n";
xml = xml.replace(/\s*<string name="team_tags">[^<]*<\/string>/, "").replace(/\s*<int name="(capacity|reserve)"[^>]*\/>/g, "");
xml = xml.replace("</map>", `    <string name="team_tags">${opt("--team", "C&amp;C")}</string>\n    <int name="capacity" value="${Number(opt("--capacity", 600))}" />\n    <int name="reserve" value="${Number(opt("--reserve", 450))}" />\n</map>`);
sh(`am force-stop ${pkg}`);
execFileSync(ADB, ["-s", serial, "shell", `run-as ${pkg} sh -c 'cat > ${prefsPath}'`], { input: xml });
console.log("Kapp settings: team_tags, capacity, reserve written");
if (args.includes("--settings-only")) process.exit(0);

// 3. the day, in order: texts, missed calls, one answered call (shortened to 8 s)
for (const e of day) {
  if (e.kind === "sms") { adb("emu", "sms", "send", e.from, e.text); console.log(`${e.at} sms  ${e.name ?? e.from}: ${e.text.slice(0, 60)}…`); await wait(1500); }
  else if (e.kind === "missed") { adb("emu", "gsm", "call", e.from); await wait(5000); adb("emu", "gsm", "cancel", e.from); console.log(`${e.at} missed call from ${e.name}`); await wait(2000); }
  else if (e.kind === "call") { adb("emu", "gsm", "call", e.from); await wait(3000); adb("emu", "gsm", "accept", e.from); await wait(8000); adb("emu", "gsm", "cancel", e.from); console.log(`${e.at} answered call with ${e.name}`); await wait(2000); }
}
console.log("done");
