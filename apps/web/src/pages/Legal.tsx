import { Link, useNavigate } from "react-router";
import { BackIcon } from "../components/Icons";
import { LanguageSwitch } from "../components/ui";
import { useI18n } from "../lib/i18n";
import { usePublicConfig } from "../lib/queries";

/**
 * Privacy policy and terms, in English and Bangla. Every statement here must match what the
 * code does (retention periods are in worker.ts cleanup, audio.ts, locate.ts and trips.ts).
 */

type Doc = { title: string; updated: string; intro: string; sections: { h: string; p: string[] }[] };

const UPDATED_EN = "Last updated: 7 November 2026";
const UPDATED_BN = "সর্বশেষ হালনাগাদ: ৭ নভেম্বর ২০২৬";

const privacy: Record<"en" | "bn", Doc> = {
  en: {
    title: "Privacy policy",
    updated: UPDATED_EN,
    intro:
      "SafeMate tells the people you choose when you need help. It keeps only what that needs, shows your location only when you decide, and never sells your data or shows ads.",
    sections: [
      {
        h: "What SafeMate keeps",
        p: [
          "Your account: your name, mobile number, password (only as a one-way hash that nobody can read back), language and settings.",
          "Your trusted people: their names and mobile numbers.",
          "During an alert: your location (about every 15 seconds while the app is open), battery level, who was told, who opened the link and who answered. If you turn on sound recording, 30-second sound clips. Photos you take during the alert. Messages between you and your people.",
          "Safe trips: the time, your note, the vehicle number and number-plate photo if you add them, and your last location. “Where are you?”: who asked, and your location while you share it. Sharing your location: who you chose and your last location, while it is on. The feed: what you write, its photo, your reactions, comments and reports.",
          "Daily check-in, if you turn it on: your time and days, and each day whether you answered.",
          "Security: for each sign-in, the browser name and IP address, and a record of sign-ins and failed attempts.",
          "A SafeMate Guard, if you pair one: its pairing data and the alerts it sends.",
          "When the app hits a problem on a phone: the error text, the page and the browser name, with numbers and link codes removed. Kept 30 days.",
        ],
      },
      {
        h: "How it is protected",
        p: [
          "Names, phone numbers, trip notes, vehicle numbers, messages, sound clips, photos and device secrets are encrypted in the database (AES-256), so a stolen copy of the database does not reveal them. All traffic uses HTTPS.",
          "The links your people get are signed and personal, and stop showing your location when the alert ends.",
          "There are no ads, no tracking and no analytics. Your data is never sold or used for marketing.",
        ],
      },
      {
        h: "Who sees what",
        p: [
          "Your trusted people see your name, number, location, battery, sound clips and photos only during an alert, through their own link. When it ends, they see only that you are safe.",
          "People following a safe trip see it, with the vehicle details you added, only while the trip is on. A person who asks “where are you?” sees your location only if you tap Share, for 15 minutes. When you share your location, only the people you pick see it, until the time you chose or until you stop. Feed posts and comments are shown without your name to people signed in to SafeMate; our team reads each post before it appears, and is not shown who wrote it either.",
          "Nobody else. The people who run SafeMate can reach the database only to keep the service working.",
        ],
      },
      {
        h: "Services SafeMate uses",
        p: [
          "SMS gateway (when SMS is turned on): receives the number and the text of each SMS SafeMate sends.",
          "Your browser's notification service (for example Google, Apple or Mozilla): delivers notifications; their content is encrypted.",
          "Maps: map pictures come from OpenStreetMap (or another map provider), which can see which area is being viewed.",
          "Nearby police and hospitals: your location, rounded to about 1 km, is sent to OpenStreetMap's Overpass service.",
          "Cloudflare: carries the connection to the SafeMate server.",
          "Google Maps: only when you or your people tap “Open in Google Maps” or directions.",
        ],
      },
      {
        h: "How long it is kept",
        p: [
          "Location trail of an alert: deleted 30 days after the alert ends. Sound clips, photos and messages: deleted after 30 days (messages of a safe trip: when the trip ends).",
          "Safe trips: the note, vehicle details and location are deleted when the trip ends (if you didn't check in, the number-plate photo stays with the alert), the rest after 30 days. Daily check-in answers: 30 days. “Where are you?”: the location is deleted when sharing ends, the request after 7 days. Feed: your posts and comments stay until you delete them (or delete your account); a post our team turns down is deleted after 7 days.",
          "Sign-ins: until you sign out, or after 30 days without use. Security records: 180 days.",
          "Alert history (times, who was told, who answered): in your account until you delete the account.",
          "Backups of the database: kept up to 14 days.",
        ],
      },
      {
        h: "Your choices",
        p: [
          "You can change your details, settings and trusted people at any time in the app. Sound recording is off unless you turn it on.",
          "Settings → Delete account removes your account, your people, devices and alert history at once. Copies in backups expire within 14 days.",
          "Settings → Where you're signed in lets you sign out other phones.",
        ],
      },
      {
        h: "Changes",
        p: ["If this policy changes, the new version appears here with a new date, and important changes are announced in the app."],
      },
    ],
  },
  bn: {
    title: "গোপনীয়তা নীতি",
    updated: UPDATED_BN,
    intro:
      "আপনার সাহায্য দরকার হলে SafeMate আপনার বেছে নেওয়া মানুষদের জানায়। এর জন্য যা দরকার শুধু সেটুকুই রাখে, আপনি চাইলে তবেই লোকেশন দেখায়, আর কখনো আপনার তথ্য বিক্রি করে না বা বিজ্ঞাপন দেখায় না।",
    sections: [
      {
        h: "SafeMate কী কী রাখে",
        p: [
          "আপনার অ্যাকাউন্ট: নাম, মোবাইল নম্বর, পাসওয়ার্ড (এমনভাবে রাখা যে কেউ পড়তে পারে না), ভাষা আর সেটিংস।",
          "আপনার বিশ্বস্ত মানুষ: তাদের নাম আর মোবাইল নম্বর।",
          "অ্যালার্টের সময়: আপনার লোকেশন (অ্যাপ খোলা থাকলে প্রায় প্রতি ১৫ সেকেন্ডে), ব্যাটারি, কাকে জানানো হয়েছে, কে লিংক খুলেছে, কে উত্তর দিয়েছে। সাউন্ড রেকর্ডিং চালু করলে ৩০ সেকেন্ডের সাউন্ড ক্লিপ। অ্যালার্টের সময় তোলা ছবি। আপনার আর প্রিয়জনদের মধ্যের মেসেজ।",
          "নিরাপদ যাত্রা: সময়, আপনার নোট, দিলে গাড়ির নম্বর ও নম্বর প্লেটের ছবি, আর শেষ লোকেশন। “আপনি কোথায়?”: কে জানতে চেয়েছে, আর আপনি শেয়ার করলে সেই সময়ের লোকেশন। লোকেশন শেয়ার: আপনি কাদের বেছে নিয়েছেন আর শেয়ার চলার সময় আপনার শেষ লোকেশন। ফিড: আপনার লেখা, তার ছবি, আপনার রিঅ্যাক্ট, কমেন্ট আর রিপোর্ট।",
          "প্রতিদিনের চেক-ইন চালু করলে: আপনার সময় ও দিন, আর প্রতিদিন আপনি উত্তর দিয়েছেন কি না।",
          "নিরাপত্তা: প্রতিটা লগইনের ব্রাউজারের নাম ও IP ঠিকানা, আর লগইন ও ভুল চেষ্টার রেকর্ড।",
          "SafeMate Guard যুক্ত করলে: তার পেয়ারিং তথ্য আর সেটা থেকে পাঠানো অ্যালার্ট।",
          "ফোনে অ্যাপে কোনো সমস্যা হলে: সমস্যার লেখা, পেজের নাম আর ব্রাউজারের নাম, নম্বর আর লিংকের কোড বাদ দিয়ে। ৩০ দিন রাখা হয়।",
        ],
      },
      {
        h: "কীভাবে সুরক্ষিত রাখা হয়",
        p: [
          "নাম, ফোন নম্বর, যাত্রার নোট, গাড়ির নম্বর, মেসেজ, সাউন্ড ক্লিপ, ছবি আর ডিভাইসের গোপন চাবি ডেটাবেসে এনক্রিপ্ট করা থাকে (AES-256), তাই ডেটাবেসের কপি চুরি হলেও এগুলো পড়া যায় না। সব যোগাযোগ HTTPS-এ হয়।",
          "আপনার মানুষদের লিংক সাইন করা ও ব্যক্তিগত, আর অ্যালার্ট শেষ হলে আর লোকেশন দেখায় না।",
          "কোনো বিজ্ঞাপন, ট্র্যাকিং বা অ্যানালিটিক্স নেই। আপনার তথ্য কখনো বিক্রি বা মার্কেটিংয়ে ব্যবহার হয় না।",
        ],
      },
      {
        h: "কে কী দেখতে পায়",
        p: [
          "আপনার বিশ্বস্ত মানুষেরা শুধু অ্যালার্টের সময়, নিজেদের লিংক দিয়ে, আপনার নাম, নম্বর, লোকেশন, ব্যাটারি, সাউন্ড ক্লিপ আর ছবি দেখে। অ্যালার্ট শেষ হলে শুধু দেখে যে আপনি নিরাপদ।",
          "নিরাপদ যাত্রা যারা ফলো করে, তারা যাত্রা চলার সময়ই শুধু সেটা দেখে, আপনার দেওয়া গাড়ির তথ্যসহ। কেউ “আপনি কোথায়?” জানতে চাইলে, আপনি শেয়ার চাপলে তবেই ১৫ মিনিট লোকেশন দেখে। লোকেশন শেয়ার করলে শুধু আপনার বেছে নেওয়া মানুষরা দেখে, আপনার ঠিক করা সময় পর্যন্ত বা আপনি বন্ধ করা পর্যন্ত। ফিডের পোস্ট আর কমেন্ট SafeMate-এ লগইন করা মানুষরা আপনার নাম ছাড়া দেখে; প্রতিটা পোস্ট প্রকাশের আগে আমাদের টিম পড়ে, তবে কে লিখেছে তা টিমকেও দেখানো হয় না।",
          "আর কেউ না। যারা SafeMate চালায়, তারা শুধু সার্ভিস চালু রাখার জন্য ডেটাবেসে যেতে পারে।",
        ],
      },
      {
        h: "SafeMate যেসব সার্ভিস ব্যবহার করে",
        p: [
          "SMS গেটওয়ে (SMS চালু থাকলে): SafeMate যে SMS পাঠায় তার নম্বর আর লেখা পায়।",
          "আপনার ব্রাউজারের নোটিফিকেশন সার্ভিস (যেমন Google, Apple বা Mozilla): নোটিফিকেশন পৌঁছে দেয়; ভেতরের লেখা এনক্রিপ্ট করা থাকে।",
          "ম্যাপ: ম্যাপের ছবি আসে OpenStreetMap (বা অন্য ম্যাপ সার্ভিস) থেকে, তারা দেখতে পায় ম্যাপের কোন এলাকা দেখা হচ্ছে।",
          "কাছের থানা ও হাসপাতাল: আপনার লোকেশন প্রায় ১ কিলোমিটারে গোল করে OpenStreetMap-এর Overpass সার্ভিসে পাঠানো হয়।",
          "Cloudflare: SafeMate সার্ভারের সঙ্গে সংযোগ বহন করে।",
          "Google Maps: শুধু আপনি বা আপনার মানুষেরা “Google Maps-এ খুলুন” বা পথ দেখানোর বোতাম চাপলে।",
        ],
      },
      {
        h: "কতদিন রাখা হয়",
        p: [
          "অ্যালার্টের লোকেশনের পথ: অ্যালার্ট শেষ হওয়ার ৩০ দিন পর মুছে যায়। সাউন্ড ক্লিপ, ছবি ও মেসেজ: ৩০ দিন পর মুছে যায় (নিরাপদ যাত্রার মেসেজ: যাত্রা শেষ হলেই)।",
          "নিরাপদ যাত্রা: যাত্রা শেষ হলেই নোট, গাড়ির তথ্য আর লোকেশন মুছে যায় (সময়মতো না জানালে নম্বর প্লেটের ছবি অ্যালার্টের সঙ্গে থাকে), বাকিটা ৩০ দিন পর। প্রতিদিনের চেক-ইনের উত্তর: ৩০ দিন। “আপনি কোথায়?”: শেয়ার শেষ হলেই লোকেশন মুছে যায়, অনুরোধটা ৭ দিন পর। ফিড: আপনার পোস্ট আর কমেন্ট থাকে যতক্ষণ না আপনি মুছে ফেলেন (বা অ্যাকাউন্ট মুছে ফেলেন); টিম যে পোস্ট প্রকাশ করে না, সেটা ৭ দিন পর মুছে যায়।",
          "লগইন: আপনি লগআউট করা পর্যন্ত, বা ৩০ দিন ব্যবহার না হলে। নিরাপত্তার রেকর্ড: ১৮০ দিন।",
          "অ্যালার্টের ইতিহাস (সময়, কাকে জানানো হয়েছে, কে উত্তর দিয়েছে): অ্যাকাউন্ট মুছে ফেলা পর্যন্ত।",
          "ডেটাবেসের ব্যাকআপ: সর্বোচ্চ ১৪ দিন।",
        ],
      },
      {
        h: "আপনার হাতে যা আছে",
        p: [
          "নিজের তথ্য, সেটিংস আর বিশ্বস্ত মানুষ যেকোনো সময় অ্যাপে বদলাতে পারেন। আপনি চালু না করলে সাউন্ড রেকর্ড হয় না।",
          "Settings → অ্যাকাউন্ট মুছুন: আপনার অ্যাকাউন্ট, মানুষ, ডিভাইস আর অ্যালার্টের ইতিহাস একসঙ্গে মুছে যায়। ব্যাকআপের কপি ১৪ দিনের মধ্যে মুছে যায়।",
          "Settings → যেখানে লগইন আছে: অন্য ফোন থেকে লগআউট করতে পারেন।",
        ],
      },
      {
        h: "পরিবর্তন",
        p: ["এই নীতি বদলালে নতুন তারিখসহ এখানে দেখাবে, আর বড় পরিবর্তন অ্যাপে জানানো হবে।"],
      },
    ],
  },
};

const terms: Record<"en" | "bn", Doc> = {
  en: {
    title: "Terms of use",
    updated: UPDATED_EN,
    intro: "By using SafeMate you agree to these terms. They are short, and the first one matters most.",
    sections: [
      {
        h: "SafeMate is not an emergency service",
        p: [
          "SafeMate tells the people you chose. It does not contact the police, an ambulance or the fire service for you. If you are in danger and can, call 999.",
        ],
      },
      {
        h: "No promise that every alert arrives",
        p: [
          "Alerts depend on your phone, its battery, internet or mobile network, GPS, SMS, notification services, and on your people seeing them. Any of these can fail. Send a test alert now and then, and keep your people's numbers right.",
        ],
      },
      {
        h: "Using SafeMate fairly",
        p: [
          "Add only people who agree to be your trusted contacts, with their correct numbers.",
          "Do not use SafeMate to harass, to send false alerts on purpose, to track anyone without their consent, or to use someone else's account.",
          "Sound recording: the rules about recording other people differ by place and case. You decide when to use it. SafeMate does not give legal advice.",
          "SafeMate is meant for people 13 years old and over.",
        ],
      },
      {
        h: "Your account",
        p: [
          "Keep your password and alert PINs to yourself. If you think someone knows them, change them and sign out other phones in Settings.",
          "SafeMate may suspend an account that is used to harm or harass others.",
        ],
      },
      {
        h: "The service",
        p: [
          "SafeMate is free. It may change, or stop; before it stops, you will be told in the app with time to save what you need. You can delete your account at any time.",
          "As far as the law allows, the people who run SafeMate are not responsible for harm caused by an alert that was late or did not arrive.",
          "These terms follow the laws of Bangladesh.",
        ],
      },
    ],
  },
  bn: {
    title: "ব্যবহারের শর্ত",
    updated: UPDATED_BN,
    intro: "SafeMate ব্যবহার করলে আপনি এই শর্তগুলোতে রাজি হচ্ছেন। এগুলো ছোট, আর প্রথমটা সবচেয়ে জরুরি।",
    sections: [
      {
        h: "SafeMate জরুরি সেবা নয়",
        p: [
          "SafeMate আপনার বেছে নেওয়া মানুষদের জানায়। আপনার হয়ে পুলিশ, অ্যাম্বুলেন্স বা ফায়ার সার্ভিসে যোগাযোগ করে না। বিপদে থাকলে, পারলে ৯৯৯-এ ফোন করুন।",
        ],
      },
      {
        h: "প্রতিটা অ্যালার্ট পৌঁছাবে, এমন নিশ্চয়তা নেই",
        p: [
          "অ্যালার্ট নির্ভর করে আপনার ফোন, ব্যাটারি, ইন্টারনেট বা মোবাইল নেটওয়ার্ক, GPS, SMS, নোটিফিকেশন সার্ভিস আর আপনার মানুষেরা সেটা দেখছে কিনা তার ওপর। এর যেকোনোটা কাজ না-ও করতে পারে। মাঝে মাঝে টেস্ট অ্যালার্ট পাঠান, আর মানুষদের নম্বর ঠিক রাখুন।",
        ],
      },
      {
        h: "SafeMate ঠিকভাবে ব্যবহার",
        p: [
          "শুধু তাদেরই যোগ করুন যারা আপনার বিশ্বস্ত মানুষ হতে রাজি, আর তাদের সঠিক নম্বর দিন।",
          "কাউকে হয়রানি করতে, ইচ্ছা করে ভুয়া অ্যালার্ট পাঠাতে, কারো অনুমতি ছাড়া তাকে ট্র্যাক করতে, বা অন্যের অ্যাকাউন্ট ব্যবহার করতে SafeMate ব্যবহার করবেন না।",
          "সাউন্ড রেকর্ডিং: অন্যকে রেকর্ড করার নিয়ম জায়গা আর ঘটনাভেদে আলাদা। কখন ব্যবহার করবেন সেটা আপনার সিদ্ধান্ত। SafeMate আইনি পরামর্শ দেয় না।",
          "SafeMate ১৩ বছর বা তার বেশি বয়সীদের জন্য।",
        ],
      },
      {
        h: "আপনার অ্যাকাউন্ট",
        p: [
          "পাসওয়ার্ড আর অ্যালার্ট পিন নিজের কাছে রাখুন। কেউ জেনে গেছে মনে হলে বদলে ফেলুন, আর Settings থেকে অন্য ফোনগুলো লগআউট করুন।",
          "অন্যকে ক্ষতি বা হয়রানি করতে কোনো অ্যাকাউন্ট ব্যবহার হলে SafeMate সেটা বন্ধ করতে পারে।",
        ],
      },
      {
        h: "সার্ভিস",
        p: [
          "SafeMate বিনামূল্যে। এটা বদলাতে বা বন্ধ হতে পারে; বন্ধ হওয়ার আগে অ্যাপে জানানো হবে, যাতে দরকারি জিনিস রাখার সময় পান। যেকোনো সময় নিজের অ্যাকাউন্ট মুছে ফেলতে পারেন।",
          "আইন যতটুকু অনুমতি দেয়, দেরিতে পৌঁছানো বা না পৌঁছানো অ্যালার্টের কারণে কোনো ক্ষতির জন্য SafeMate পরিচালনাকারীরা দায়ী নন।",
          "এই শর্তগুলো বাংলাদেশের আইন অনুযায়ী।",
        ],
      },
    ],
  },
};

export function Legal({ doc }: { doc: "privacy" | "terms" }) {
  const { lang, s } = useI18n();
  const nav = useNavigate();
  const email = usePublicConfig().data?.supportEmail;
  const d = (doc === "privacy" ? privacy : terms)[lang === "bn" ? "bn" : "en"];
  return (
    <div className="safe-top mx-auto w-full max-w-[38rem] px-5 pb-16 pt-4">
      <header className="mb-6 flex items-center gap-2">
        <button
          onClick={() => (window.history.length > 1 ? nav(-1) : nav("/"))}
          className="-ml-2 grid h-11 w-11 place-items-center rounded-full text-ink hover:bg-ink/5"
          aria-label={s.back}
        >
          <BackIcon />
        </button>
        <span className="flex-1" />
        <LanguageSwitch />
      </header>
      <h1 className="text-[30px] font-bold leading-tight tracking-[-0.015em]">{d.title}</h1>
      <p className="mt-1 text-[14px] text-muted">{d.updated}</p>
      <p className="mt-5 text-[17px] leading-relaxed text-ink-2">{d.intro}</p>
      {d.sections.map((sec) => (
        <section key={sec.h} className="mt-8">
          <h2 className="text-[20px] font-semibold">{sec.h}</h2>
          {sec.p.map((p) => (
            <p key={p} className="mt-2.5 text-[16px] leading-relaxed text-ink-2">
              {p}
            </p>
          ))}
        </section>
      ))}
      <section className="mt-8">
        <h2 className="text-[20px] font-semibold">{s.legal.contactTitle}</h2>
        <p className="mt-2.5 text-[16px] leading-relaxed text-ink-2">
          {email ? (
            <>
              {s.legal.contactEmail}{" "}
              <a href={`mailto:${email}`} className="font-semibold text-ink underline underline-offset-4">
                {email}
              </a>
            </>
          ) : (
            s.legal.contactApp
          )}
        </p>
      </section>
      <p className="mt-10 text-[15px]">
        <Link to={doc === "privacy" ? "/terms" : "/privacy"} replace className="font-semibold text-ink underline underline-offset-4">
          {doc === "privacy" ? s.legal.terms : s.legal.privacy}
        </Link>
      </p>
    </div>
  );
}
