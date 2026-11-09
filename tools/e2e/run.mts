/**
 * End-to-end check in a real browser at phone size.
 * Needs: API running with the built web app (WEB_DIST) at BASE_URL, and the same .env (APP_SECRET).
 *   npx tsx --env-file=.env tools/e2e/run.mts
 * Screenshots go to tools/e2e/shots/.
 */
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import path from "node:path";
import pg from "pg";
import { Keys } from "../../apps/api/src/lib/crypto.ts";
import { NAME_COLUMNS, openName, useNameKeys } from "../../apps/api/src/lib/names.ts";

const { chromium, devices } = createRequire(import.meta.url)("playwright");

const BASE = process.env.BASE_URL ?? "http://localhost:8080";
const shots = path.resolve("tools/e2e/shots");
mkdirSync(shots, { recursive: true });
const db = new pg.Pool({ connectionString: process.env.DATABASE_URL });
const keys = new Keys(process.env.APP_SECRET!);
const phone = `0171${Math.floor(1000000 + Math.random() * 8999999)}`;
/** The server must be started with ADMIN_PHONES set to this number for the feed review step. */
const ADMIN_PHONE = process.env.E2E_ADMIN_PHONE ?? "01719000099";
// Phone numbers are stored encrypted; the database finds them by their keyed index.
const ownerIdx = keys.phoneIdx(`+88${phone}`);

const step = (msg: string) => console.log(`• ${msg}`);
// In development the server prints SMS to its log instead of sending them (SMS_PROVIDER=log).
const SERVER_LOG = process.env.SERVER_LOG ?? "";

// A stand-in for the Overpass API (nearby police / hospitals). The server uses it when started
// with OVERPASS_URL=http://127.0.0.1:8099/ ; otherwise that step is skipped.
const fakeOverpass = createServer((req, res) => {
  let body = "";
  req.on("data", (c) => (body += c));
  req.on("end", () => {
    const m = /around:\d+,([\d.-]+),([\d.-]+)/.exec(decodeURIComponent(body.replace(/\+/g, " ")));
    const [lat, lng] = m ? [Number(m[1]), Number(m[2])] : [23.78, 90.4];
    res.setHeader("Content-Type", "application/json");
    res.end(
      JSON.stringify({
        elements: [
          {
            type: "node",
            lat: lat + 0.004,
            lon: lng + 0.002,
            tags: { amenity: "police", name: "Gulshan Thana", phone: "+880 2-9881813" },
          },
          {
            type: "way",
            center: { lat: lat - 0.009, lon: lng + 0.006 },
            tags: { amenity: "hospital", name: "City General Hospital" },
          },
          {
            type: "node",
            lat: lat + 0.002,
            lon: lng - 0.001,
            tags: { amenity: "pharmacy", name: "Lazz Pharma" },
          },
        ],
      }),
    );
  });
});
fakeOverpass.listen(8099, "127.0.0.1").unref();
async function smsCodeFor(phoneE164: string): Promise<string> {
  for (let i = 0; i < 50; i++) {
    const lines = existsSync(SERVER_LOG) ? readFileSync(SERVER_LOG, "utf8").split("\n") : [];
    const line = [...lines].reverse().find((l) => l.includes(`[sms] to ${phoneE164}:`) && /\b\d{6}\b/.test(l));
    if (line) return line.match(/\b(\d{6})\b/)![1]!;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(`no SMS code for ${phoneE164} in ${SERVER_LOG}`);
}
function assert(cond: unknown, msg: string): asserts cond {
  if (!cond) throw new Error(`FAILED: ${msg}`);
}

// A fake microphone, so the sound recording can be tested.
const browser = await chromium.launch({ args: ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream"] });
// A Bangladeshi phone: the app still opens in English, which is the default.
const phoneDevice = { ...devices["Pixel 5"], locale: "bn-BD" };
const owner = await browser.newContext({
  ...phoneDevice,
  geolocation: { latitude: 23.8151, longitude: 90.4255, accuracy: 12 },
  permissions: ["geolocation", "microphone", "accelerometer", "gyroscope"],
});
const page = await owner.newPage();
const errors: string[] = [];
page.on("pageerror", (e: Error) => errors.push(e.message));
page.on("console", (m: { type: () => string; text: () => string }) => {
  // HTTP errors are expected in some steps (401 before login, offline); real JS errors are not.
  const t = m.text();
  if (m.type() === "error" && !t.startsWith("Failed to load resource") && !t.includes("ERR_INTERNET_DISCONNECTED")) errors.push(t);
});
type Shootable = { screenshot: (o: object) => Promise<unknown> };
const shot = (p: Shootable, name: string) => p.screenshot({ path: path.join(shots, `${name}.png`), fullPage: true });

type Page = typeof page;
/** History lives in Settings (the feed took its place in the bottom menu). */
async function openHistory(p: Page) {
  await p.getByRole("navigation").getByRole("link", { name: "Settings" }).click();
  await p.getByRole("link", { name: /^History/ }).click();
  await p.waitForURL("**/history");
}
/** Press and hold a button like a finger would. */
async function hold(p: Page, name: string | RegExp, ms: number) {
  const el = p.getByRole("button", { name });
  await el.scrollIntoViewIfNeeded();
  const b = (await el.boundingBox())!;
  await p.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
  await p.mouse.down();
  await p.waitForTimeout(ms);
  await p.mouse.up();
}
// Names are sealed in the database (lib/names.ts): pick rows by name after opening them here.
useNameKeys(keys);
async function watchToken(contactName: string): Promise<string> {
  const r = await db.query<{ id: string; contact_name: string }>(
    `SELECT ac.id, ac.contact_name FROM alert_contacts ac JOIN alerts a ON a.id = ac.alert_id JOIN users u ON u.id = a.user_id
     WHERE u.phone_idx = $1 ORDER BY a.started_at DESC`,
    [ownerIdx],
  );
  return keys.signLink("watch", r.rows.find((x) => openName(x.contact_name) === contactName)!.id);
}

step("welcome (English by default)");
await page.goto(BASE + "/");
await page.waitForURL("**/welcome");
await page.getByText("Your safety. Our priority.").waitFor();
await shot(page, "01-welcome");

step("register");
await page.getByRole("link", { name: "Get started" }).click();
await page.getByLabel("Your name").fill("Farha Islam");
await page.getByLabel("Mobile number").fill(phone);
assert((await page.getByRole("link", { name: "Privacy policy" }).getAttribute("href")) === "/privacy", "privacy link on register");
await page.getByLabel("Password").fill("short");
await page.getByRole("button", { name: "Create account" }).click();
await page.getByText("Use at least 8 characters.").waitFor();
await shot(page, "02-register-error");
await page.getByLabel("Password").fill("a strong pass 42");
await page.getByRole("button", { name: "Create account" }).click();
await page.waitForURL("**/setup");

step("setup, step 1: add contacts");
await page.getByText("Step 1 of 5").waitFor();
await shot(page, "02b-setup-people");
await page.getByRole("button", { name: "Add a person" }).click();
const dialog = page.getByRole("dialog");
await dialog.getByLabel("Name").fill("Rima Akter");
await dialog.getByLabel("Mobile number").fill("01711000011");
await shot(page, "03-add-contact");
await dialog.getByRole("button", { name: "Save" }).click();
await page.getByRole("dialog", { name: "Send invite link" }).waitFor();
await page.getByText("/c/").waitFor();
await shot(page, "04-invite-sheet");
await page.getByRole("button", { name: "Close" }).click();
for (const [name, ph] of [
  ["Md. Hasan", "01711000012"],
  ["Nadia Rahman", "01811000013"],
]) {
  await page.getByRole("button", { name: "Add a person" }).first().click();
  await page.getByRole("dialog").getByLabel("Name").fill(name!);
  await page.getByRole("dialog").getByLabel("Mobile number").fill(ph!);
  await page.getByRole("dialog").getByRole("button", { name: "Save" }).click();
  await page.getByRole("dialog", { name: "Send invite link" }).waitFor();
  await page.getByRole("button", { name: "Close" }).click();
}
await page.getByText("Nadia Rahman").waitFor();
await shot(page, "05-setup-people-added");

step("setup, steps 2-5");
await page.getByRole("button", { name: "Next" }).click();
await page.getByText("Make sure your alerts reach them").waitFor();
assert((await page.getByText("Hasn't turned on alerts yet").count()) === 3, "3 not reached yet");
await shot(page, "05b-setup-invite");
await page.getByRole("button", { name: "Next" }).click();
await page.getByText("Step 3 of 5").waitFor();
await page.getByRole("button", { name: /Next|Skip for now/ }).click();
await page.getByText("Allow your location").waitFor();
await page.getByRole("button", { name: /Next|Skip for now/ }).click();
await page.getByText("Try it once").waitFor();
await page.getByRole("button", { name: "Send a test alert" }).waitFor();
await shot(page, "05c-setup-test");
await page.getByRole("button", { name: "Go to SafeMate" }).click();
await page.getByText("3 trusted people").waitFor();
await page.getByRole("navigation").getByRole("link", { name: "People" }).click();
await page.getByText("Nadia Rahman").waitFor();
await shot(page, "05-people");

step("add device");
await page.getByRole("link", { name: "Device" }).click();
await page.getByRole("button", { name: "Add a device" }).click();
await page.getByRole("dialog").getByLabel("Device name").fill("My key ring");
await page.getByRole("dialog").getByRole("button", { name: "Add a device" }).click();
await page.getByText("Put these into the device").waitFor();
await shot(page, "06-device-credentials");
await page.getByRole("button", { name: "I've saved it" }).click();

step("home");
await page.getByRole("link", { name: "Home" }).click();
await page.getByText("3 trusted people").waitFor();
await shot(page, "07-home");

step("safety check: shows what is missing, and the test button works");
await page.getByText(/\d left to do/).waitFor();
await page.getByText("Rima Akter, Md. Hasan and Nadia Rahman can't get alerts on their phone yet").waitFor();
await shot(page, "07b-safety-check");
await page.getByRole("button", { name: "Test", exact: true }).click();
await page.getByText("Test alert is on").waitFor();
await hold(page, "Hold: I'm safe", 1800);
await page.getByText("3 trusted people").waitFor();
await page.getByRole("button", { name: /Safety score/ }).click();
await page.getByText("Tested in the last 30 days").waitFor();
await page.getByRole("button", { name: /Safety score/ }).click();

step("hold SOS 3 s");
{
  const sos = page.getByRole("button", { name: "Hold for 3 seconds to alert your people" });
  await sos.scrollIntoViewIfNeeded();
  const box = (await sos.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.waitForTimeout(1500);
  await shot(page, "08-sos-holding");
  await page.waitForTimeout(1800);
  await page.mouse.up();
}
await page.getByText("Your alert is on").waitFor();

step("SMS backup from her phone");
await page.getByText("Text them from your phone").waitFor();
await page.getByRole("link", { name: "SMS Rima Akter" }).waitFor();
await page.waitForTimeout(800);
await shot(page, "09-alert-on");

step("contact opens the watch link");
const contactCtx = await browser.newContext({
  ...phoneDevice,
  geolocation: { latitude: 23.7905, longitude: 90.4126, accuracy: 20 },
  permissions: ["geolocation"],
});
const cpage = await contactCtx.newPage();
cpage.on("pageerror", (e: Error) => errors.push(`contact: ${e.message}`));
await cpage.goto(`${BASE}/a/${await watchToken("Rima Akter")}`);
await cpage.getByText("Farha Islam needs help").waitFor();
await cpage.waitForTimeout(800);
await shot(cpage, "10-contact-watch");

step("police and hospitals near her");
const nearby = (await (await fetch(`${BASE}/api/watch/${await watchToken("Rima Akter")}/nearby`)).json()) as { places: unknown[] };
if (nearby.places.length) {
  await cpage.getByRole("heading", { name: "Police and hospitals near her" }).waitFor();
  await cpage.getByRole("link", { name: "Directions to Gulshan Thana" }).waitFor();
  assert(
    (await cpage.getByRole("link", { name: "Find police nearby" }).getAttribute("href"))!.startsWith(
      "https://www.google.com/maps/search/police%20station/@",
    ),
    "google maps police search",
  );
  assert((await cpage.getByRole("link", { name: "Call Gulshan Thana" }).getAttribute("href")) === "tel:+88029881813", "thana phone");
  await cpage.getByRole("heading", { name: "Police and hospitals near her" }).scrollIntoViewIfNeeded();
  await cpage.screenshot({ path: path.join(shots, "10b-contact-nearby.png") });
} else console.log("  (skipped: start the server with OVERPASS_URL=http://127.0.0.1:8099/)");

step("I'm coming");
await cpage.getByRole("button", { name: "I'm coming" }).click();
await cpage.getByText("You said you are coming").waitFor();
await cpage.getByRole("button", { name: "Share my location with Farha" }).click();
await cpage.getByText("Farha can see how far away you are").waitFor();
await shot(cpage, "11-contact-coming");

step("owner sees it live");
await page.getByText("Rima Akter is coming").waitFor({ timeout: 8000 });
await page.getByText(/^Rima Akter: [\d.,]+ (km|m) away/).waitFor({ timeout: 8000 });
await shot(page, "12-owner-help-coming");

step("a photo taken during the alert reaches her people at once");
const photoFile = await page.screenshot({ type: "png" });
await page
  .locator('input[type="file"][accept="image/*"]')
  .setInputFiles({ name: "photo.png", mimeType: "image/png", buffer: photoFile });
await page.getByText("1 photo sent").waitFor({ timeout: 10_000 });
await cpage.getByRole("heading", { name: "Photos" }).waitFor({ timeout: 10_000 });
const shown = cpage.getByRole("img", { name: /^Photo taken/ }).first();
await shown.waitFor();
assert((await shown.evaluate((img: HTMLImageElement) => img.naturalWidth)) > 0, "photo loads on the contact page");

step("messages: one tap from her, a typed answer from Rima, live on both sides");
{
  const herChat = page.locator("section").filter({ has: page.getByRole("heading", { name: "Messages with your people" }) });
  await herChat.getByRole("button", { name: "Call me" }).click();
  const hisChat = cpage.locator("section").filter({ has: cpage.getByRole("heading", { name: "Messages" }) });
  await hisChat.getByText("Call me").waitFor({ timeout: 10_000 });
  await hisChat.getByLabel("Write a message").fill("On my way, 5 minutes");
  await hisChat.getByRole("button", { name: "Send" }).click();
  await herChat.getByText("On my way, 5 minutes").waitFor({ timeout: 10_000 });
  await herChat.getByText("Rima Akter").waitFor();
  await herChat.scrollIntoViewIfNeeded();
  await shot(page, "12b-owner-chat");
  await hisChat.scrollIntoViewIfNeeded();
  await shot(cpage, "12c-contact-chat");
}

step("owner holds I'm safe");
await hold(page, "Hold: I'm safe", 1800);
await page.getByText("3 trusted people").waitFor();
await cpage.getByText("Farha is safe").waitFor({ timeout: 8000 });
await shot(cpage, "13-contact-safe");

step("history (in Settings)");
await openHistory(page);
await page.getByText("SOS in the app").first().click();
await page.getByText("What happened").waitFor();
await page.waitForTimeout(600);
await shot(page, "14-history-detail");

step("report for the police: timeline, people, photo, ready to save as PDF");
await page.getByRole("link", { name: "Report for the police" }).click();
await page.getByRole("heading", { name: "SafeMate incident report" }).waitFor();
await page.getByText("Said they were coming").first().waitFor();
const reportPhoto = page.getByRole("img", { name: /^Photo taken/ }).first();
await reportPhoto.waitFor();
assert((await reportPhoto.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth > 0)) === true, "photo in the report");
await page.emulateMedia({ media: "print" });
assert(!(await page.getByRole("button", { name: "Save as PDF / Print" }).isVisible()), "buttons hidden when printed");
await page.pdf({ path: path.join(shots, "15-report.pdf"), format: "A4", printBackground: true });
await page.emulateMedia({ media: "screen" });
await page.getByRole("link", { name: "Back" }).click();
await page.getByText("What happened").waitFor();

step("turn on the alert PIN and secret PIN");
await page.getByRole("link", { name: "Settings" }).click();
await page.getByLabel("Alert PIN").fill("2468");
await page.getByLabel("Secret PIN, for danger").fill("1357");
await page.getByLabel("Enter your password to confirm").first().fill("a strong pass 42");
await page.getByRole("button", { name: "Turn on PIN" }).click();
await page.getByText("PIN is on. You need it to end an alert.").waitFor();
await page.getByText("PIN is on").scrollIntoViewIfNeeded();
await shot(page, "15-settings-pin");

if (SERVER_LOG) {
  step("confirm the phone number with an SMS code");
  await page.getByRole("button", { name: "Send code" }).click();
  const vcode = await smsCodeFor(`+88${phone}`);
  await page.getByLabel("Code from the SMS").fill(vcode);
  await page.getByRole("button", { name: "Confirm" }).click();
  await page.getByText("Your number is confirmed.").waitFor();
}

step("name for SMS");
await page.getByLabel("Name in SMS (English letters)").fill("Farha");
await page.getByLabel("Name in SMS (English letters)").locator("xpath=ancestor::form").getByRole("button", { name: "Save" }).click();
await page.waitForTimeout(500);
await page.getByLabel("Name in SMS (English letters)").scrollIntoViewIfNeeded();
await shot(page, "15b-settings-sms-name");

step("duress: forced to stop the alert");
await page.getByRole("link", { name: "Home" }).click();
await hold(page, "Hold for 3 seconds to alert your people", 3300);
await page.getByText("Your alert is on").waitFor();
await hold(page, "Hold: I'm safe", 1800);
const pinSheet = page.getByRole("dialog", { name: "Enter your alert PIN" });
await pinSheet.getByLabel("PIN").fill("0000");
await pinSheet.getByRole("button", { name: "End alert" }).click();
await pinSheet.getByText("Wrong PIN.").waitFor();
await shot(page, "16-pin-wrong");
await pinSheet.getByLabel("PIN").fill("1357");
await pinSheet.getByRole("button", { name: "End alert" }).click();
// Her phone looks exactly like after "I'm safe"
await page.getByText("3 trusted people").waitFor();
await shot(page, "17-duress-looks-normal");

step("contact is warned, and her location still updates");
await cpage.goto(`${BASE}/a/${await watchToken("Rima Akter")}`);
await cpage.getByText("She may be forced to stop her alert").waitFor();
assert((await cpage.getByRole("link", { name: /Call Farha/ }).count()) === 0, "no call button after duress");
await cpage.waitForTimeout(600);
await shot(cpage, "18-contact-duress");
const before = Number(
  (
    await db.query(
      "SELECT count(*) FROM alert_locations l JOIN alerts a ON a.id = l.alert_id JOIN users u ON u.id = a.user_id WHERE u.phone_idx = $1 AND a.status <> 'resolved'",
      [ownerIdx],
    )
  ).rows[0].count,
);
await owner.setGeolocation({ latitude: 23.8172, longitude: 90.4281, accuracy: 10 });
await page.waitForTimeout(16_500);
const after = Number(
  (
    await db.query(
      "SELECT count(*) FROM alert_locations l JOIN alerts a ON a.id = l.alert_id JOIN users u ON u.id = a.user_id WHERE u.phone_idx = $1 AND a.status <> 'resolved'",
      [ownerIdx],
    )
  ).rows[0].count,
);
assert(after > before, `silent location sharing (before ${before}, after ${after})`);
assert((await page.getByText("Your alert is on").count()) === 0, "her screen stays normal");

step("silent sharing goes on after a reload (P30)");
await page.reload();
await page.getByText("3 trusted people").waitFor();
const beforeReload = after;
await owner.setGeolocation({ latitude: 23.8181, longitude: 90.429, accuracy: 10 });
await page.waitForTimeout(16_500);
const afterReload = Number(
  (
    await db.query(
      "SELECT count(*) FROM alert_locations l JOIN alerts a ON a.id = l.alert_id JOIN users u ON u.id = a.user_id WHERE u.phone_idx = $1 AND a.status <> 'resolved'",
      [ownerIdx],
    )
  ).rows[0].count,
);
assert(afterReload > beforeReload, `silent sharing after reload (before ${beforeReload}, after ${afterReload})`);
assert((await page.getByText("Your alert is on").count()) === 0, "her screen stays normal after reload");

step("later, she ends the silent alert in Settings");
await page.getByRole("link", { name: "Settings" }).click();
await page.getByText("End a silent alert").first().click();
await page.locator("details").getByLabel("Alert PIN").fill("2468");
await page.locator("details").getByRole("button", { name: "End a silent alert" }).click();
await page.getByText("Done. If an alert was still running").waitFor();
await cpage.getByText("Farha is safe").waitFor({ timeout: 8000 });

step("offline SOS: text people from the phone");
await page.getByRole("link", { name: "Home" }).click();
await page.getByText("3 trusted people").waitFor();
await owner.setOffline(true);
await page.getByText("You're offline. SOS still lets you text your people.").waitFor();
await hold(page, "Hold for 3 seconds to alert your people", 3300);
await page.getByText("No internet. Text your people now.").waitFor({ timeout: 10_000 });
await page.getByRole("link", { name: "SMS Rima Akter" }).waitFor();
const smsHref = await page.getByRole("link", { name: "SMS Rima Akter" }).getAttribute("href");
assert(smsHref?.startsWith("sms:+8801711000011?&body=SafeMate%20SOS"), `sms link: ${smsHref}`);
assert(decodeURIComponent(smsHref!).includes("maps.google.com/?q=23.81"), "location in SMS");
await shot(page, "19-offline-sos");

step("offline reload: the app still opens from the phone");
await page.reload();
await page.getByText("No internet. Text your people now.").waitFor({ timeout: 10_000 });

step("back online: the alert goes out by itself");
await owner.setOffline(false);
await page.getByText("Your alert is on").waitFor({ timeout: 20_000 });
await hold(page, "Hold: I'm safe", 1800);
await page.getByRole("dialog", { name: "Enter your alert PIN" }).getByLabel("PIN").fill("2468");
await page.getByRole("button", { name: "End alert" }).click();
await page.getByText("3 trusted people").waitFor();

step("safe trip: start");
await page.getByRole("button", { name: /Safe trip/ }).click();
await page.getByText("15 min", { exact: true }).click();
await page.getByLabel("Where are you going? (optional)").fill("Home from campus");
await page.getByLabel("Vehicle number (optional)").fill("Dhaka Metro Ga 11-2233");
await page
  .getByRole("dialog")
  .locator('input[type="file"]')
  .setInputFiles({ name: "plate.png", mimeType: "image/png", buffer: await page.screenshot({ type: "png" }) });
await page.getByRole("dialog").getByRole("img", { name: "Photo of the number plate" }).waitFor();
await page.getByRole("dialog").getByText("Rima Akter", { exact: true }).click();
await shot(page, "21-trip-start");
await page.getByRole("button", { name: "Start trip" }).click();
await page.getByText("Safe trip: Home from campus").waitFor();
await page.getByText("Vehicle: Dhaka Metro Ga 11-2233").waitFor();
await page.getByText("Number plate photo added").waitFor();
await page.getByText(/1[45] min left/).waitFor();
await shot(page, "22-trip-on");
await page.getByText("Rima Akter can follow your trip").waitFor();

step("trip follow: Rima sees the trip live");
const followToken: string = await page.evaluate(
  async () => (await (await fetch("/api/trips/active")).json()).trip.followers[0].url.split("/f/")[1],
);
await cpage.goto(`${BASE}/f/${followToken}`);
await cpage.getByText("Farha is on her way").waitFor();
await cpage.getByText("Home from campus").waitFor();
await cpage.getByText("Vehicle: Dhaka Metro Ga 11-2233").waitFor();
const plateImg = cpage.getByRole("img", { name: "Photo of the number plate" });
await plateImg.waitFor();
await cpage.waitForFunction(() => {
  const img = document.querySelector<HTMLImageElement>('img[alt="Photo of the number plate"]');
  return !!img && img.complete && img.naturalWidth > 0;
});
await cpage.waitForTimeout(600);
await shot(cpage, "22b-follow");
{
  const followChat = cpage.locator("section").filter({ has: cpage.getByRole("heading", { name: "Messages" }) });
  await followChat.getByRole("button", { name: "Are you OK?" }).click();
  await page.getByRole("button", { name: /^Messages 1$/ }).waitFor({ timeout: 25_000 });
  await page.getByRole("button", { name: /^Messages/ }).click();
  const sheet = page.getByRole("dialog", { name: "Messages with your people" });
  await sheet.getByText("Are you OK?").waitFor();
  await sheet.getByRole("button", { name: "All fine" }).click();
  await followChat.getByText("All fine").waitFor({ timeout: 10_000 });
  await page.getByRole("button", { name: "Close" }).click();
}

step("safe trip: +15 min");
await page.getByRole("button", { name: "+15 min" }).click();
await page.getByText(/(29|30) min left/).waitFor();

step("safe trip: time is up");
{
  // Move the trip's time into the past, then run the server's "overdue" timer for that time.
  const r = await db.query<{ id: string; due_at: Date }>(
    `UPDATE trips SET due_at = now() - interval '1 minute'
     WHERE ended_at IS NULL AND user_id = (SELECT id FROM users WHERE phone_idx = $1) RETURNING id, due_at`,
    [ownerIdx],
  );
  const trip = r.rows[0]!;
  await page.reload();
  await page.getByText("Time is up. Are you safe?").waitFor();
  await page.getByText(/Your people are alerted in [34]:\d\d/).waitFor();
  await shot(page, "23-trip-time-up");
  await db.query("INSERT INTO jobs(kind, payload, run_at) VALUES ('trip_overdue', $1, now())", [
    { tripId: trip.id, dueAt: trip.due_at.toISOString() },
  ]);
}
await page.getByText("You didn't check in from your safe trip").waitFor({ timeout: 20_000 });
await shot(page, "24-trip-alert");
await cpage.goto(`${BASE}/f/${followToken}`);
await cpage.getByText("Farha may need help").waitFor();
await cpage.getByRole("link", { name: "Open her live alert" }).waitFor();
await shot(cpage, "24b-follow-alerted");

step("contact sees why");
await cpage.goto(`${BASE}/a/${await watchToken("Rima Akter")}`);
await cpage.getByText("Farha didn't check in").waitFor();
await cpage.getByText("Her trip: Home from campus").waitFor();
await cpage.getByText("Vehicle: Dhaka Metro Ga 11-2233").waitFor();
assert(
  (
    await db.query(
      "SELECT 1 FROM alert_photos p JOIN trips t ON t.alert_id = p.alert_id WHERE t.vehicle IS NULL AND t.vehicle_photo IS NULL",
    )
  ).rowCount! >= 1,
  "the plate photo moved to the alert and the trip forgot it",
);
await shot(cpage, "25-contact-trip");

step("ended with the password instead of the PIN: her people are asked to check on her");
await hold(page, "Hold: I'm safe", 1800);
const pwSheet = page.getByRole("dialog", { name: "Enter your alert PIN" });
await pwSheet.getByRole("button", { name: "Forgot your PIN? Use your password" }).click();
await pwSheet.getByLabel("Password").fill("a strong pass 42");
await pwSheet.getByRole("button", { name: "End alert" }).click();
await page.getByText("3 trusted people").waitFor();
await cpage.getByText("Farha's alert was ended").waitFor({ timeout: 10_000 });
await cpage.getByText(/not with her alert PIN/).waitFor();
await shot(cpage, "25b-contact-password-end");

step("safe trip: 'I'm here' needs the PIN");
await page.getByRole("button", { name: /Safe trip/ }).click();
await page.getByRole("button", { name: "Start trip" }).click();
await page.getByText("30 min left").or(page.getByText("29 min left")).waitFor();
await page.getByRole("button", { name: "I'm here" }).click();
await page.getByRole("dialog", { name: "Enter your alert PIN" }).getByLabel("PIN").fill("2468");
await page.getByRole("dialog").getByRole("button", { name: "I'm here" }).click();
await page.getByRole("button", { name: /Safe trip/ }).waitFor();

step("safer ride: camera at once, ride type, one tap to start");
{
  const chooser = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: "Safer ride" }).click();
  await (await chooser).setFiles({ name: "plate.png", mimeType: "image/png", buffer: await page.screenshot({ type: "png" }) });
  const ride = page.getByRole("dialog", { name: "Safer ride" });
  await ride.getByRole("img", { name: "Photo of the number plate" }).waitFor();
  await ride.getByRole("button", { name: "CNG" }).click();
  await ride.getByLabel("Number plate, if you can read it (optional)").fill("Dhaka Metro Tha 12-3456");
  assert(await ride.getByRole("checkbox", { name: "Rima Akter" }).isChecked(), "first people follow by default");
  await shot(page, "22b-safer-ride");
  await ride.getByRole("button", { name: "Start ride" }).click();
  await page.getByText("Safe trip: CNG ride").waitFor();
  await page.getByText("Vehicle: Dhaka Metro Tha 12-3456").waitFor();
  await page.getByText("Number plate photo added").waitFor();
  await page.getByText(/Rima Akter.* can follow your trip/).waitFor();
  await page.getByRole("button", { name: "Safer ride" }).click();
  await page.getByRole("dialog", { name: "Safer ride" }).getByText("A safe trip is already on.", { exact: false }).waitFor();
  await page.getByRole("dialog", { name: "Safer ride" }).getByRole("button", { name: "OK" }).click();
  await page.getByRole("button", { name: "I'm here" }).click();
  await page.getByRole("dialog", { name: "Enter your alert PIN" }).getByLabel("PIN").fill("2468");
  await page.getByRole("dialog").getByRole("button", { name: "I'm here" }).click();
  await page.getByRole("button", { name: /Safe trip/ }).waitFor();
}

step("I've arrived: pick once, then one tap with 3 seconds to undo");
{
  await page.getByRole("button", { name: /I've arrived safely/ }).click();
  const pick = page.getByRole("dialog", { name: "Who should know you arrived?" });
  assert(await pick.getByRole("checkbox", { name: "Rima Akter" }).isChecked(), "first people ticked");
  await pick.getByRole("button", { name: "Tell them" }).click();
  await page
    .getByText(/^Told Rima Akter|send an SMS/)
    .first()
    .waitFor();
  await shot(page, "22a-arrived");
  await page.getByRole("button", { name: /I've arrived safely.*Rima Akter/ }).click();
  await page.getByText(/Telling them in \d/).waitFor();
  await page.getByRole("button", { name: "Undo" }).click();
  await page.getByRole("button", { name: /I've arrived safely/ }).waitFor();
}

step("shake to send SOS: off until she turns it on; a shake starts the countdown");
{
  await page.getByRole("navigation").getByRole("link", { name: "Settings" }).click();
  const shake = page.locator("section").filter({ has: page.getByRole("heading", { name: "Shake to send SOS" }) });
  await shake.getByRole("button", { name: "Turn on" }).click();
  await shake.getByText("Try it once", { exact: false }).waitFor();
  await page.getByRole("navigation").getByRole("link", { name: "Home" }).click();
  await page.getByText("Hello, Farha").waitFor();
  await page.evaluate(async () => {
    for (let i = 0; i < 5; i++) {
      window.dispatchEvent(
        new DeviceMotionEvent("devicemotion", { accelerationIncludingGravity: { x: i % 2 ? -30 : 30, y: 0, z: 9.81 }, interval: 16 }),
      );
      await new Promise((r) => setTimeout(r, 180));
    }
  });
  const cd = page.getByRole("alertdialog", { name: "Sending SOS" });
  await cd.waitFor();
  await cd.getByRole("button", { name: "Cancel" }).click();
  await cd.waitFor({ state: "detached" });
  // Off again: the rest of the run uses the phone normally.
  await page.getByRole("navigation").getByRole("link", { name: "Settings" }).click();
  await shake.getByRole("button", { name: "Turn off" }).click();
  await page.getByRole("navigation").getByRole("link", { name: "Home" }).click();
  await page.getByText("Hello, Farha").waitFor();
}

step("share live location: chosen people see it, she stops it");
{
  await page.getByRole("button", { name: "Share location" }).click();
  const share = page.getByRole("dialog", { name: "Share your live location" });
  await share.getByRole("button", { name: "2 hr" }).click();
  assert(await share.getByRole("checkbox", { name: "Rima Akter" }).isChecked(), "first people chosen by default");
  await shot(page, "22c-share-start");
  await share.getByRole("button", { name: "Start sharing" }).click();
  await page.getByText("Sharing your location").waitFor();
  await page.getByText(/Rima Akter.* can see where you are/).waitFor();
  await page.getByText(/^1 hr 5\d min left$|^2 hr 0 min left$/).waitFor();
  await shot(page, "22d-share-on");
  const shareToken: string = await page.evaluate(
    async () => (await (await fetch("/api/trips/active")).json()).trip.followers[0].url.split("/f/")[1],
  );
  await cpage.goto(`${BASE}/f/${shareToken}`);
  await cpage.getByText("Farha is sharing her location").waitFor();
  await cpage.getByText(/^Until /).waitFor();
  await shot(cpage, "22e-share-follow");
  await page.getByRole("button", { name: "Stop sharing" }).click();
  await page.getByRole("dialog", { name: "Enter your alert PIN" }).getByLabel("PIN").fill("2468");
  await page.getByRole("dialog").getByRole("button", { name: "Stop sharing" }).click();
  await page.getByRole("button", { name: /Safe trip/ }).waitFor();
  await cpage.reload();
  await cpage.getByText("Farha stopped sharing her location").waitFor();
}

step("sound recording: on in Settings, clips during an alert, heard by her people, kept in History");
await owner.addInitScript(() => ((globalThis as { __safemateClipMs?: number }).__safemateClipMs = 2500));
await page.reload();
await page.getByRole("link", { name: "Settings" }).click();
{
  const sec = page.locator("section").filter({ has: page.getByRole("heading", { name: "Sound recording" }) });
  await sec.getByRole("button", { name: "Turn on" }).click();
  await sec.getByText("On", { exact: true }).waitFor();
  await shot(page, "26a-settings-audio");
}
await page.getByRole("link", { name: "Home" }).click();
await hold(page, "Hold for 3 seconds to alert your people", 3300);
await page.getByText("Your alert is on").waitFor();
await page.getByText(/Recording sound, \d+ clips? sent/).waitFor({ timeout: 15_000 });
await page.screenshot({ path: path.join(shots, "26b-alert-recording.png") });
await cpage.goto(`${BASE}/a/${await watchToken("Rima Akter")}`);
await cpage.getByText("Sound from her phone").waitFor();
assert((await cpage.locator("audio").count()) >= 1, "contact sees a clip");
await shot(cpage, "26c-contact-audio");
await hold(page, "Hold: I'm safe", 1800);
await page.getByRole("dialog", { name: "Enter your alert PIN" }).getByLabel("PIN").fill("2468");
await page.getByRole("button", { name: "End alert" }).click();
await page.getByText("3 trusted people").waitFor();
await openHistory(page);
await page.getByText("SOS in the app").first().click();
await page.getByText("Sound recordings").waitFor();
assert((await page.getByRole("link", { name: "Download" }).count()) >= 1, "download link");
await shot(page, "26d-history-audio");
await page.getByRole("link", { name: "Settings" }).click();
await page
  .locator("section")
  .filter({ has: page.getByRole("heading", { name: "Sound recording" }) })
  .getByRole("button", { name: "Turn off" })
  .click();
await page.getByRole("link", { name: "Home" }).click();

step("fake call");
await page.getByRole("button", { name: "Fake call" }).click();
await page.getByText("Now", { exact: true }).click();
await shot(page, "26-fake-call-setup");
await page.getByRole("button", { name: "Start", exact: true }).click();
await page.getByText("Incoming call").waitFor();
await page.getByText("Ammu", { exact: true }).waitFor();
await page.screenshot({ path: path.join(shots, "27-fake-call-ringing.png") });
await page.getByRole("button", { name: "Accept" }).click();
await page.getByText(/^00:0\d$/).waitFor();
await page.screenshot({ path: path.join(shots, "28-fake-call-talking.png") });
await page.getByRole("button", { name: "End", exact: true }).click();
await page.getByText("3 trusted people").waitFor();

step("helplines");
await page.getByRole("button", { name: /Helplines/ }).click();
assert((await page.getByRole("link", { name: /^109 Violence/ }).getAttribute("href")) === "tel:109", "109 link");
assert((await page.getByRole("link", { name: /^999 National/ }).getAttribute("href")) === "tel:999", "999 link");
await shot(page, "29-helplines");

step("what-to-do guides open from Helplines, even with no internet");
await owner.setOffline(true);
await page.getByRole("link", { name: /What to do/ }).click();
await page.waitForURL("**/guides");
await page.getByRole("heading", { name: "What to do" }).waitFor();
await page.getByText("After a sexual assault").click();
await page.getByText(/within 72 hours/).waitFor();
assert((await page.getByRole("link", { name: /^01320000888/ }).count()) === 0, "closed guide hides its calls");
await page.getByText("Harassment online: threats, photos, blackmail").click();
assert((await page.getByRole("link", { name: /^01320000888/ }).getAttribute("href")) === "tel:01320000888", "PCSW link");
await shot(page, "29a-guides");
await owner.setOffline(false);
await page.goBack();
await page.getByText("Hello, Farha").waitFor();

step("safe places near her, from Home");
await page.getByRole("link", { name: "Safe places" }).click();
await page.waitForURL("**/places");
await page.getByRole("heading", { name: "Safe places near you" }).waitFor();
if (nearby.places.length) {
  await page.getByRole("link", { name: "Directions to Gulshan Thana" }).waitFor();
  assert(
    (await page.getByRole("link", { name: "Call Gulshan Thana" }).getAttribute("href")) === "tel:+88029881813",
    "places thana phone",
  );
  await page.getByRole("link", { name: "Directions to Lazz Pharma" }).waitFor();
  await page.getByRole("button", { name: "Pharmacies" }).click();
  assert((await page.getByRole("link", { name: "Directions to Gulshan Thana" }).count()) === 0, "filter hides police");
  await page.getByRole("link", { name: "Directions to Lazz Pharma" }).waitFor();
  await page.getByRole("button", { name: "All", exact: true }).click();
}
assert(
  (await page.getByRole("link", { name: "Police on Google Maps" }).getAttribute("href"))!.startsWith(
    "https://www.google.com/maps/search/police%20station/@",
  ),
  "places google search",
);
await shot(page, "29b-safe-places");
await page.goBack();
await page.getByText("Hello, Farha").waitFor();

step("siren");
await page.getByRole("button", { name: "Siren", exact: true }).click();
const siren = page.getByRole("alertdialog", { name: "SIREN ON" });
await siren.waitFor();
assert(await siren.getByRole("button", { name: "Stop siren" }).isVisible(), "stop button");
assert(await siren.getByText("Hold: send SOS too").isVisible(), "sos hold");
await page.screenshot({ path: path.join(shots, "29b-siren.png") });
await siren.getByRole("button", { name: "Stop siren" }).click();
await siren.waitFor({ state: "detached" });

step("long-press shortcuts on the app icon: SOS (with a countdown to cancel), siren, fake call");
await page.goto(`${BASE}/?do=sos`);
const countdown = page.getByRole("alertdialog", { name: "Sending SOS" });
await countdown.waitFor();
await shot(page, "29a-shortcut-sos");
await countdown.getByRole("button", { name: "Cancel" }).click();
await countdown.waitFor({ state: "detached" });
await page.waitForTimeout(5500);
assert((await page.getByText("Your alert is on").count()) === 0, "cancelled shortcut SOS sends nothing");
assert(new URL(page.url()).search === "", "shortcut parameter removed");
await page.goto(`${BASE}/?do=siren`);
await page.getByRole("alertdialog", { name: "SIREN ON" }).getByRole("button", { name: "Stop siren" }).click();
await page.goto(`${BASE}/?do=fakecall`);
await page.getByRole("dialog", { name: "Fake call" }).waitFor();
await page.getByRole("button", { name: "Close" }).click();

step("where are you? a person asks, she shares for 15 minutes");
const rimaRow = (
  await db.query<{ id: string; invite_version: number; name: string }>(
    "SELECT c.id, c.invite_version, c.name FROM contacts c JOIN users u ON u.id = c.user_id WHERE u.phone_idx = $1",
    [ownerIdx],
  )
).rows.find((c) => openName(c.name) === "Rima Akter")!;
await cpage.goto(`${BASE}/c/${keys.signLink("invite", rimaRow.id, rimaRow.invite_version)}`);
// Is this your number? (P26)
await cpage.getByText("Is this your number?").waitFor();
await cpage.getByText(/^01711-•••\d{3}$/).waitFor();
await cpage.getByRole("button", { name: "No, it's wrong" }).click();
await cpage.getByText("Farha has been told to fix it.").waitFor();
await cpage.getByRole("button", { name: "Change" }).click();
await cpage.getByRole("button", { name: "Yes, it's mine" }).click();
await cpage.getByText("You confirmed it. Thank you.").waitFor();
await cpage.getByRole("button", { name: "Ask where she is" }).click();
await cpage.getByText(/^Asked at /).waitFor();
await page.getByText("Rima Akter asks where you are").waitFor({ timeout: 10_000 });
await shot(page, "29c-locate-ask");
await owner.setGeolocation({ latitude: 23.7806, longitude: 90.4074, accuracy: 15 });
await page.getByRole("button", { name: "Share 15 min" }).click();
await page.getByText("Sharing your location with Rima Akter").waitFor();
await cpage.getByText("Farha is sharing her location").waitFor({ timeout: 15_000 });
await cpage.getByRole("link", { name: "Open in Google Maps" }).waitFor();
await cpage.waitForTimeout(800);
await shot(cpage, "29d-locate-contact");
await page.getByRole("button", { name: "Stop", exact: true }).click();
await page.getByText("Sharing your location with Rima Akter").waitFor({ state: "detached" });
await cpage.getByText("Where is Farha?").waitFor({ timeout: 15_000 });

step("where she is signed in: a second login shows up, and she signs it out");
const laptopCtx = await browser.newContext({
  viewport: { width: 1280, height: 800 },
  userAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36",
});
const lp = await laptopCtx.newPage();
await lp.goto(`${BASE}/login`);
await lp.getByLabel("Mobile number").fill(phone);
await lp.getByLabel("Password").fill("a strong pass 42");
await lp.getByRole("button", { name: "Log in" }).click();
await lp.getByText("Hello, Farha").waitFor();
await page.getByRole("link", { name: "Settings" }).click();
const sessions = page.locator("#sessions");
await sessions.getByText("Chrome on Windows").waitFor();
await sessions.getByText("This one").waitFor();
await sessions.scrollIntoViewIfNeeded();
await shot(page, "29e-sessions");
await sessions.getByRole("button", { name: "Sign out Chrome on Windows" }).click();
await sessions.getByText("Signed out.", { exact: false }).waitFor();
assert((await sessions.getByText("Chrome on Windows").count()) === 0, "laptop gone from the list");
await lp.reload();
await lp.waitForURL(/\/(welcome|login)/);
await laptopCtx.close();

step("quick exit: one tap leaves for Google, and she is still logged in when she comes back");
const exitSection = page.locator("section").filter({ has: page.getByRole("heading", { name: "Quick exit" }) });
await exitSection.getByRole("button", { name: "Turn on" }).click();
await page.getByRole("link", { name: "Home" }).click();
await page.getByRole("button", { name: "Exit", exact: true }).waitFor();
await shot(page, "29f-quick-exit");
await page.route("https://www.google.com/**", (r) =>
  r.fulfill({ contentType: "text/html", body: "<title>Google</title><p>Google</p>" }),
);
await page.getByRole("button", { name: "Exit", exact: true }).click();
await page.waitForURL("https://www.google.com/");
await page.unroute("https://www.google.com/**");
await page.goto(`${BASE}/`);
await page.getByText("Hello, Farha").waitFor();
await page.getByRole("link", { name: "Settings" }).click();
await exitSection.getByRole("button", { name: "Turn off" }).click();
assert((await page.getByRole("button", { name: "Exit", exact: true }).count()) === 0, "exit button off");

step("safety score: on Home until she hides it in Settings");
{
  const sec = page.locator("section").filter({ has: page.getByRole("heading", { name: "Safety score on Home" }) });
  await sec.getByRole("button", { name: "Turn off" }).click();
  await sec.getByText("Off", { exact: true }).waitFor();
  await page.getByRole("link", { name: "Home" }).click();
  await page.getByText("Hello, Farha").waitFor();
  assert((await page.getByRole("button", { name: /Safety score/ }).count()) === 0, "score hidden");
  await page.getByRole("link", { name: "Settings" }).click();
  await sec.getByRole("button", { name: "Turn on" }).click();
  await sec.getByText("On", { exact: true }).waitFor();
}

step("daily check-in: off until she turns it on; one tap answers; no answer alerts her people");
{
  // Headless Chrome has no push service: a stand-in subscription says "notifications are on".
  await db.query(
    `INSERT INTO push_subscriptions(user_id, endpoint, p256dh, auth)
     SELECT id, 'https://push.example.com/e2e-owner', 'x', 'y' FROM users WHERE phone_idx = $1`,
    [ownerIdx],
  );
  const uid: string = (await db.query("SELECT id FROM users WHERE phone_idx = $1", [ownerIdx])).rows[0].id;
  await page.reload();
  const sec = page.locator("section").filter({ has: page.getByRole("heading", { name: "Daily check-in" }) });
  await sec.getByText(/It's off/).waitFor();
  await sec.getByRole("button", { name: "Turn on" }).click();
  await sec.getByText("On", { exact: true }).waitFor();
  // A time later today (so it is not asked during the test).
  const dhaka = new Date(Date.now() + 6 * 3600_000 + 40 * 60_000);
  const hhmm = dhaka.getUTCDate() === new Date(Date.now() + 6 * 3600_000).getUTCDate() ? dhaka.toISOString().slice(11, 16) : "23:59";
  await sec.getByLabel("Time").fill(hhmm);
  await sec.getByRole("button", { name: "Save changes" }).click();
  await sec.getByText("Saved.").waitFor();
  await sec.scrollIntoViewIfNeeded();
  await shot(page, "29g-checkin-settings");

  await page.getByRole("link", { name: "Home" }).click();
  await page.getByText(/Today's check-in:/).waitFor();
  await page.getByRole("button", { name: "Not today" }).click();
  await page.getByText("No check-in today.").waitFor();
  await page.getByRole("button", { name: "Undo" }).click();
  await page.getByText(/Today's check-in:/).waitFor();

  // The question arrives (as the server would at her time): one tap answers.
  await db.query(
    `INSERT INTO checkins(user_id, day, asked_at, due_at)
     VALUES ($1, (now() AT TIME ZONE 'Asia/Dhaka')::date, now(), now() + interval '30 minutes')`,
    [uid],
  );
  await page.reload();
  await page.getByRole("heading", { name: "Are you home safe?" }).waitFor();
  await shot(page, "29h-checkin-question");
  await page.getByRole("button", { name: "30 min later" }).click();
  for (let n = 0; ; n++) {
    const r = await db.query("SELECT snoozes FROM checkins WHERE user_id = $1", [uid]);
    if (r.rows[0].snoozes === 1) break;
    assert(n < 50, "'30 min later' reached the server");
    await new Promise((res) => setTimeout(res, 100));
  }
  await page.getByRole("button", { name: "I'm home" }).click();
  await page.getByRole("heading", { name: "Are you home safe?" }).waitFor({ state: "detached" });
  const answered = await db.query("SELECT answer, snoozes FROM checkins WHERE user_id = $1", [uid]);
  assert(answered.rows[0].answer === "home" && answered.rows[0].snoozes === 1, "answered after one '30 min later'");

  // Yesterday's question with no answer: the time is up, her people are told.
  const missed = await db.query<{ id: string; due_at: Date }>(
    `INSERT INTO checkins(user_id, day, asked_at, due_at)
     VALUES ($1, (now() AT TIME ZONE 'Asia/Dhaka')::date - 1, now() - interval '30 minutes', date_trunc('second', now()))
     RETURNING id, due_at`,
    [uid],
  );
  await db.query("INSERT INTO jobs(kind, payload, run_at) VALUES ('checkin', $1, now())", [
    { checkinId: missed.rows[0]!.id, dueAt: missed.rows[0]!.due_at.toISOString(), step: "alert" },
  ]);
  await page.getByText("You didn't answer your daily check-in").waitFor({ timeout: 20_000 });
  await shot(page, "29i-checkin-alert");
  await cpage.goto(`${BASE}/a/${await watchToken("Rima Akter")}`);
  await cpage.getByText("Farha didn't answer her check-in").waitFor();
  await shot(cpage, "29j-contact-checkin");
  await hold(page, "Hold: I'm safe", 1800);
  await page.getByRole("dialog", { name: "Enter your alert PIN" }).getByLabel("PIN").fill("2468");
  await page.getByRole("button", { name: "End alert" }).click();
  await page.getByText("3 trusted people").waitFor();

  await page.getByRole("link", { name: "Settings" }).click();
  await sec.getByRole("button", { name: "Turn off" }).click();
  await sec.getByText(/It's off/).waitFor();
  await db.query("DELETE FROM push_subscriptions WHERE endpoint = 'https://push.example.com/e2e-owner'");
}

step("recovery code: made once in Settings, with the password");
const recSection = page.locator("section").filter({ has: page.getByRole("heading", { name: "Recovery code" }) });
await recSection.getByText("You don't have a recovery code yet.").waitFor();
await recSection.getByLabel("Enter your password to confirm").fill("a strong pass 42");
await recSection.getByRole("button", { name: "Make a recovery code" }).click();
await recSection.getByText("Write it down now.", { exact: false }).waitFor();
const recoveryCode = (await recSection.locator("p.font-mono").textContent())!.trim();
assert(/^[A-Z2-9]{4}(-[A-Z2-9]{4}){3}$/.test(recoveryCode), `recovery code format: ${recoveryCode}`);
await recSection.scrollIntoViewIfNeeded();
await shot(page, "29g-recovery-code");
await recSection.getByRole("button", { name: "I've written it down" }).click();
await recSection.getByText(/You made your recovery code on/).waitFor();

step("her data: download everything, and delete an alert from history");
const dataSection = page.locator("section").filter({ has: page.getByRole("heading", { name: "Your data" }) });
await dataSection.getByLabel("Enter your password to confirm").fill("a strong pass 42");
const [download] = await Promise.all([
  page.waitForEvent("download"),
  dataSection.getByRole("button", { name: "Download my data" }).click(),
]);
assert(
  /^safemate-my-data-\d{4}-\d{2}-\d{2}\.json$/.test(download.suggestedFilename()),
  `download name ${download.suggestedFilename()}`,
);
const mine = JSON.parse(readFileSync((await download.path())!, "utf8")) as {
  account: { name: string };
  trustedPeople: unknown[];
  alerts: unknown[];
};
assert(mine.account.name === "Farha Islam" && mine.trustedPeople.length === 3 && mine.alerts.length > 0, "my data file");
await openHistory(page);
const historyLinks = page.locator('main a[href^="/history/"]');
await historyLinks.first().waitFor();
const historyBefore = await historyLinks.count();
await historyLinks.first().click();
await page.getByRole("button", { name: "Delete from history" }).click();
const delSheet = page.getByRole("dialog", { name: "Delete this alert?" });
await delSheet.getByLabel("PIN").fill("2468");
await shot(page, "29h-delete-alert");
await delSheet.getByRole("button", { name: "Delete", exact: true }).click();
await page.waitForURL("**/history");
await page.waitForTimeout(500);
assert((await historyLinks.count()) === historyBefore - 1, `one alert fewer (${historyBefore} → ${await historyLinks.count()})`);
await page.getByRole("navigation").getByRole("link", { name: "Settings" }).click();
await page.getByRole("link", { name: "Home" }).click();

step("feed: an anonymous story, published by the admin, then reactions and comments");
{
  await page.getByRole("navigation").getByRole("link", { name: "Feed" }).click();
  await page.getByRole("heading", { name: "Feed" }).waitFor();
  await page.getByRole("button", { name: "Write your story" }).click();
  const sheet = page.getByRole("dialog", { name: "Your story" });
  await sheet.getByRole("button", { name: "On transport" }).click();
  const what = sheet.getByLabel("What happened?");
  await what.fill("He gave me his number 01712 345678 and kept following me.");
  await sheet.getByText("Remove the phone number first.", { exact: false }).waitFor();
  assert(await sheet.getByRole("button", { name: "Send" }).isDisabled(), "send blocked with a phone number");
  await what.fill("A man kept pushing against me on the bus. I said loudly 'move away', two women stood with me and he got off.");
  await sheet.getByLabel("Area (optional)").fill("Mirpur 10");
  await sheet
    .locator('input[type="file"]')
    .setInputFiles({ name: "stop.png", mimeType: "image/png", buffer: await page.screenshot({ type: "png" }) });
  await sheet.getByRole("img", { name: "Photo of the place (optional)" }).waitFor();
  await shot(page, "30a-feed-write");
  await sheet.getByRole("button", { name: "Send" }).click();
  await page.getByRole("dialog", { name: "Sent" }).waitFor();
  await page.getByRole("dialog", { name: "Sent" }).getByRole("link", { name: "My posts" }).click();
  await page.getByText("Waiting for review").waitFor();

  // The admin (ADMIN_PHONES) publishes it; the review page never shows who wrote it.
  const adminCtx = await browser.newContext({ ...phoneDevice });
  const ap = await adminCtx.newPage();
  await ap.goto(BASE);
  const signedIn = await ap.evaluate(async (phone: string) => {
    const h = { "Content-Type": "application/json", "X-SafeMate": "1" };
    const body = JSON.stringify({ name: "Team", phone, password: "team-review-2026" });
    const r = await fetch("/api/auth/register", { method: "POST", headers: h, body });
    if (r.ok) return true;
    return (await fetch("/api/auth/login", { method: "POST", headers: h, body })).ok;
  }, ADMIN_PHONE);
  assert(signedIn, "admin signed in");
  const isAdmin = (await ap.evaluate(async () => (await fetch("/api/admin/feed")).status)) === 200;
  if (isAdmin) {
    await ap.goto(`${BASE}/admin/feed`);
    await ap.getByText("two women stood with me", { exact: false }).waitFor();
    assert(!(await ap.getByText("Farha").count()), "no author on the review page");
    await shot(ap, "30b-feed-review");
    await ap.getByRole("button", { name: "Publish" }).first().click();
    await ap
      .getByText("Nothing waiting.")
      .or(ap.getByText(/Waiting \(\d+\)/))
      .first()
      .waitFor();

    // Someone else supports her and comments.
    await ap.goto(`${BASE}/feed`);
    const card = ap.getByRole("article").filter({ hasText: "two women stood with me" }).first();
    await card.getByRole("button", { name: /I'm with you/ }).click();
    await card.getByRole("button", { name: /I'm with you 1/ }).waitFor();
    await card.getByRole("link", { name: /Comment/ }).click();
    await ap.getByLabel("Write a comment").fill("You were brave. You are not alone.");
    await ap.getByRole("button", { name: "Send", exact: true }).click();
    await ap.getByText("You were brave. You are not alone.").waitFor();

    // She sees it as her post, with the comment, and replies as the writer.
    await page.goto(`${BASE}/feed`);
    const mine = page.getByRole("article").filter({ hasText: "two women stood with me" }).first();
    await mine.getByText("Your post").waitFor();
    await mine.getByRole("link", { name: "1 comment" }).click();
    await page.getByText("You were brave. You are not alone.").waitFor();
    await page.getByLabel("Write a comment").fill("Thank you, it helps.");
    await page.getByRole("button", { name: "Send", exact: true }).click();
    await page.getByText("Thank you, it helps.").waitFor();
    await page.getByText("Writer", { exact: true }).waitFor();
    await shot(page, "30c-feed-post");
    await shot(ap, "30d-feed-other");
  } else console.log(`  (admin review skipped: start the server with ADMIN_PHONES=${ADMIN_PHONE})`);
  await adminCtx.close();

  // History is now in Settings, next to her posts.
  await page.getByRole("navigation").getByRole("link", { name: "Settings" }).click();
  await page.getByRole("link", { name: /^My posts/ }).waitFor();
  await shot(page, "30e-settings-rows");
  await page.getByRole("navigation").getByRole("link", { name: "Home" }).click();
}

step("Bangla");
await page.getByRole("link", { name: "Settings" }).click();
await page.getByRole("button", { name: "বাংলা" }).first().click();
await page.getByText("অ্যালার্ট কীভাবে ছড়াবে").waitFor();
await shot(page, "20-settings-bn");
await page.getByRole("link", { name: "হোম" }).click();
await page.getByText("৩ জন বিশ্বস্ত মানুষ").waitFor();
await shot(page, "21-home-bn");

step("contact invite page");
const hasan = (
  await db.query<{ id: string; invite_version: number; name: string }>(
    "SELECT c.id, c.invite_version, c.name FROM contacts c JOIN users u ON u.id = c.user_id WHERE u.phone_idx = $1",
    [ownerIdx],
  )
).rows.find((x) => openName(x.name) === "Md. Hasan")!;
const inv = keys.signLink("invite", hasan.id, hasan.invite_version);
await cpage.goto(`${BASE}/c/${inv}`);
await cpage.getByText("Farha Islam trusts you").waitFor();
await shot(cpage, "22-invite");

step("privacy policy and terms");
await cpage.goto(`${BASE}/privacy`);
await cpage.getByRole("heading", { name: "Privacy policy", level: 1 }).waitFor();
await cpage.getByText("Location trail of an alert: deleted 30 days after the alert ends.", { exact: false }).waitFor();
await shot(cpage, "22b-privacy");
await cpage.getByRole("link", { name: "Terms of use" }).click();
await cpage.getByRole("heading", { name: "Terms of use", level: 1 }).waitFor();
await cpage.getByText("SafeMate is not an emergency service").waitFor();
await cpage.getByRole("button", { name: "বাংলা" }).click();
await cpage.getByRole("heading", { name: "ব্যবহারের শর্ত", level: 1 }).waitFor();
await cpage.getByRole("button", { name: "English" }).click();

step("bad link");
await cpage.goto(`${BASE}/a/AAAAAAAAAAAAAAAAAAAAAA.bad`);
await cpage.getByText("This link is not valid, or it has expired.").waitFor();

if (SERVER_LOG) {
  step("forgot password: SMS code, new password, logged in");
  const fresh = await browser.newContext({ ...phoneDevice });
  const rp = await fresh.newPage();
  rp.on("pageerror", (e: Error) => errors.push(`reset: ${e.message}`));
  await rp.goto(`${BASE}/login`);
  await rp.getByRole("link", { name: "Forgot your password?" }).click();
  await rp.waitForURL("**/reset"); // the login page has a "Mobile number" field too
  await rp.getByRole("button", { name: "Send code" }).waitFor();
  await rp.getByLabel("Mobile number").fill(phone);
  await rp.getByRole("button", { name: "Send code" }).click();
  await rp.getByText("If this number has a SafeMate account").waitFor();
  const rcode = await smsCodeFor(`+88${phone}`);
  await rp.getByLabel("Code from the SMS").fill(rcode);
  await rp.getByLabel("New password").fill("a newer pass 43");
  await shot(rp, "23-reset");
  await rp.getByRole("button", { name: "Save and log in" }).click();
  // Logged in: the app now follows her saved language (Bangla, from the step above)
  await rp.getByText(/3 trusted people|৩ জন বিশ্বস্ত মানুষ/).waitFor();
  await shot(rp, "24-after-reset");
  // the old session on the first phone is signed out
  const meOld = await page.evaluate(async () => (await fetch("/api/me")).status);
  assert(meOld === 401, `old session should be signed out (got ${meOld})`);
}

step("forgot password without SMS: the recovery code");
{
  const rc = await browser.newContext({ ...phoneDevice });
  const rcp = await rc.newPage();
  await rcp.goto(`${BASE}/reset`);
  await rcp.getByRole("button", { name: "No SMS? Use your recovery code" }).click();
  await rcp.getByLabel("Mobile number").fill(phone);
  await rcp.getByLabel("Recovery code").fill(recoveryCode.toLowerCase());
  await rcp.getByLabel("New password").fill("a third pass 44");
  await shot(rcp, "24b-recover");
  await rcp.getByRole("button", { name: "Save and log in" }).click();
  await rcp.getByText(/3 trusted people|৩ জন বিশ্বস্ত মানুষ/).waitFor();
  await rc.close();
}

step("no name or note stored in plain text (P15)");
for (const [table, , col] of NAME_COLUMNS) {
  const n = (
    await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM ${table} WHERE ${col} IS NOT NULL AND ${col} NOT LIKE 'enc1:%'`)
  ).rows[0]!.n;
  assert(n === 0, `${table}.${col}: ${n} plain`);
}

await browser.close();
await db.end();
assert(errors.length === 0, `browser errors:\n${errors.join("\n")}`);
console.log(`\nAll steps passed. Screenshots in ${shots}`);
