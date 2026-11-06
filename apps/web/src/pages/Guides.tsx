import { useNavigate } from "react-router";
import { BackIcon, PhoneIcon } from "../components/Icons";
import { LanguageSwitch } from "../components/ui";
import { useI18n } from "../lib/i18n";

/**
 * Short "what to do" guides, in Bangla and English. Part of the app itself, so they open with
 * no internet. Facts checked November 2026 (sources in docs/DECISIONS.md, D48); they need a
 * yearly check and a lawyer's review before wide release (docs/PROBLEMS.md).
 */
interface Call {
  n: string;
  label: string;
}
interface Guide {
  id: string;
  title: string;
  steps: string[];
  calls: Call[];
}
interface Guides {
  title: string;
  intro: string;
  note: string;
  items: Guide[];
}

const content: Record<"en" | "bn", Guides> = {
  en: {
    title: "What to do",
    intro: "Short steps for hard moments. They work without internet. If you are in danger right now, call 999.",
    note: "Checked November 2026. This is general information, not legal advice. For your own case, call 16430 for free legal aid.",
    items: [
      {
        id: "street",
        title: "Someone is following or harassing you",
        steps: [
          "Go towards people: a shop, a counter, a busy place. Don't lead them to your home.",
          "Make it public. Say loudly: “Stop. Leave me alone.” The siren in SafeMate gets attention fast.",
          "Hold SOS to alert your people. If you are in danger, call 999. It is free.",
          "If it is safe, note the time, the place, what they look like, and a vehicle number. Take a photo only if it doesn't put you at risk.",
          "Harassment and stalking are crimes. You can report them later (see “Going to the police”).",
        ],
        calls: [{ n: "999", label: "Emergency" }],
      },
      {
        id: "online",
        title: "Harassment online: threats, photos, blackmail",
        steps: [
          "Don't delete anything. Take screenshots that show the name, the profile link, the date and the time.",
          "Don't pay and don't send anything more. Blackmailers usually come back for more.",
          "Block the person, and report the post or account in the app.",
          "Police Cyber Support for Women helps women online. Its officers are women, and you can start without going to a police station. Facebook page: PCSW.PHQ.",
          "109 also gives advice about online abuse.",
        ],
        calls: [
          { n: "01320000888", label: "Police Cyber Support for Women" },
          { n: "109", label: "Violence against women" },
        ],
      },
      {
        id: "assault",
        title: "After a sexual assault",
        steps: [
          "It is not your fault. Get to a safe place and call someone you trust. If you are in danger, call 999.",
          "See a doctor as soon as you can. Medicines that prevent HIV and pregnancy work best within 72 hours.",
          "One-Stop Crisis Centres (OCC) at government medical college hospitals give treatment, the medical examination, counselling and help with the police, in one place. 109 can tell you the nearest one.",
          "If you can, keep the clothes you wore in a paper bag, and try not to wash before the examination. If you already have, still go: care helps at any time.",
          "You decide whether to go to the police. Free legal advice: 16430.",
        ],
        calls: [
          { n: "109", label: "Violence against women" },
          { n: "999", label: "Emergency" },
        ],
      },
      {
        id: "police",
        title: "Going to the police",
        steps: [
          "You can go to any police station. Ask for the desk for women, children and the elderly, or a woman officer. You can take someone with you.",
          "For a crime, ask them to record a case. For a threat or something lost, they write a General Diary (GD). Ask for the number and a copy.",
          "The High Court has ordered police stations to record every rape complaint. If a station won't take yours, you can file it directly with the court, for violence against women at the Nari-o-Shishu tribunal. Legal aid (16430) can give you a lawyer, free.",
          "Bring what you have: photos, screenshots, witnesses' names, medical papers. SafeMate's alert report can be printed from History.",
        ],
        calls: [{ n: "16430", label: "Free legal aid" }],
      },
      {
        id: "home",
        title: "Violence at home",
        steps: [
          "If you are in danger now, go to a neighbour or another safe place, and call 999.",
          "109 is free, day and night: help with rescue, shelter, counselling and legal advice.",
          "Under the Domestic Violence (Prevention and Protection) Act 2010, you, or someone for you, can ask a court for a protection order to stop the violence. The court can also make orders about where you live, compensation, and the children.",
          "Keep a record: dates, what happened, photos of injuries, doctor's papers. Keep copies outside the home or with someone you trust.",
        ],
        calls: [
          { n: "109", label: "Violence against women" },
          { n: "16430", label: "Free legal aid" },
        ],
      },
    ],
  },
  bn: {
    title: "কী করবেন",
    intro: "কঠিন মুহূর্তের জন্য ছোট ছোট ধাপ। ইন্টারনেট ছাড়াও খোলে। এখনই বিপদে থাকলে ৯৯৯-এ ফোন করুন।",
    note: "নভেম্বর ২০২৬-এ যাচাই করা। এটি সাধারণ তথ্য, আইনি পরামর্শ নয়। নিজের বিষয়ে বিনা খরচে আইনি সহায়তার জন্য ১৬৪৩০-এ ফোন করুন।",
    items: [
      {
        id: "street",
        title: "কেউ পিছু নিচ্ছে বা হয়রানি করছে",
        steps: [
          "মানুষের দিকে যান: দোকান, কাউন্টার, ভিড়ের জায়গা। তাকে নিজের বাসার দিকে নিয়ে যাবেন না।",
          "সবাইকে জানিয়ে দিন। জোরে বলুন: “থামুন। আমাকে বিরক্ত করবেন না।” SafeMate-এর সাইরেন দ্রুত মানুষের নজর টানে।",
          "SOS চেপে ধরে প্রিয়জনদের জানান। বিপদে থাকলে ৯৯৯-এ ফোন করুন, বিনা খরচে।",
          "নিরাপদ হলে সময়, জায়গা, তাকে দেখতে কেমন, আর গাড়ির নম্বর লিখে রাখুন। ছবি তুলবেন শুধু যদি তাতে আপনার বিপদ না বাড়ে।",
          "হয়রানি ও পিছু নেওয়া অপরাধ। পরে পুলিশে জানাতে পারেন (দেখুন “পুলিশের কাছে যাওয়া”)।",
        ],
        calls: [{ n: "999", label: "জরুরি সেবা" }],
      },
      {
        id: "online",
        title: "অনলাইনে হয়রানি: হুমকি, ছবি, ব্ল্যাকমেইল",
        steps: [
          "কিছুই মুছবেন না। স্ক্রিনশট নিন, যাতে নাম, প্রোফাইলের লিংক, তারিখ ও সময় দেখা যায়।",
          "টাকা দেবেন না, আর কিছু পাঠাবেন না। ব্ল্যাকমেইলকারীরা সাধারণত আবার চায়।",
          "তাকে ব্লক করুন, আর অ্যাপে পোস্ট বা অ্যাকাউন্টটি রিপোর্ট করুন।",
          "পুলিশ সাইবার সাপোর্ট ফর উইমেন অনলাইনে নারীদের সাহায্য করে। সেখানে নারী কর্মকর্তারা কাজ করেন, আর থানায় না গিয়েও শুরু করা যায়। ফেসবুক পেজ: PCSW.PHQ।",
          "১০৯-ও অনলাইন হয়রানিতে পরামর্শ দেয়।",
        ],
        calls: [
          { n: "01320000888", label: "পুলিশ সাইবার সাপোর্ট ফর উইমেন" },
          { n: "109", label: "নারী নির্যাতন প্রতিরোধ" },
        ],
      },
      {
        id: "assault",
        title: "যৌন নির্যাতনের পরে",
        steps: [
          "এটা আপনার দোষ নয়। নিরাপদ জায়গায় যান, আর বিশ্বাসের কাউকে ফোন করুন। বিপদে থাকলে ৯৯৯-এ ফোন করুন।",
          "যত দ্রুত পারেন ডাক্তার দেখান। এইচআইভি ও গর্ভধারণ ঠেকানোর ওষুধ ৭২ ঘণ্টার মধ্যে সবচেয়ে ভালো কাজ করে।",
          "সরকারি মেডিকেল কলেজ হাসপাতালের ওয়ান-স্টপ ক্রাইসিস সেন্টার (OCC) এক জায়গায় চিকিৎসা, ডাক্তারি পরীক্ষা, কাউন্সেলিং আর পুলিশের কাজে সাহায্য দেয়। সবচেয়ে কাছেরটি কোথায়, ১০৯ বলে দিতে পারে।",
          "পারলে পরনের কাপড় কাগজের ব্যাগে রেখে দিন, আর পরীক্ষার আগে গোসল না করার চেষ্টা করুন। করে ফেললেও যান: চিকিৎসা যেকোনো সময় কাজে আসে।",
          "পুলিশের কাছে যাবেন কি না, সেটা আপনার সিদ্ধান্ত। বিনা খরচে আইনি পরামর্শ: ১৬৪৩০।",
        ],
        calls: [
          { n: "109", label: "নারী নির্যাতন প্রতিরোধ" },
          { n: "999", label: "জরুরি সেবা" },
        ],
      },
      {
        id: "police",
        title: "পুলিশের কাছে যাওয়া",
        steps: [
          "যেকোনো থানায় যেতে পারেন। নারী, শিশু ও বয়স্কদের জন্য আলাদা ডেস্ক বা একজন নারী কর্মকর্তার কথা বলুন। সঙ্গে কাউকে নিতে পারেন।",
          "অপরাধ হলে মামলা নিতে বলুন। হুমকি বা কিছু হারালে সাধারণ ডায়েরি (জিডি) হয়। নম্বর আর একটি কপি চেয়ে নিন।",
          "হাইকোর্ট সব থানাকে ধর্ষণের প্রতিটি অভিযোগ নিতে নির্দেশ দিয়েছে। থানা অভিযোগ না নিলে সরাসরি আদালতে করতে পারেন; নারী নির্যাতনের ক্ষেত্রে নারী ও শিশু নির্যাতন দমন ট্রাইব্যুনালে। আইনি সহায়তা (১৬৪৩০) বিনা খরচে আইনজীবী দিতে পারে।",
          "যা আছে নিয়ে যান: ছবি, স্ক্রিনশট, সাক্ষীদের নাম, ডাক্তারি কাগজ। SafeMate-এর অ্যালার্ট রিপোর্ট ইতিহাস থেকে প্রিন্ট করা যায়।",
        ],
        calls: [{ n: "16430", label: "সরকারি আইনি সহায়তা" }],
      },
      {
        id: "home",
        title: "ঘরে নির্যাতন",
        steps: [
          "এখনই বিপদে থাকলে প্রতিবেশীর কাছে বা অন্য নিরাপদ জায়গায় যান, আর ৯৯৯-এ ফোন করুন।",
          "১০৯ দিনরাত বিনা খরচে: উদ্ধার, আশ্রয়, কাউন্সেলিং আর আইনি পরামর্শে সাহায্য করে।",
          "পারিবারিক সহিংসতা (প্রতিরোধ ও সুরক্ষা) আইন ২০১০ অনুযায়ী আপনি, বা আপনার হয়ে অন্য কেউ, সহিংসতা থামাতে আদালতে সুরক্ষা আদেশ চাইতে পারেন। আদালত থাকার জায়গা, ক্ষতিপূরণ আর সন্তানদের বিষয়েও আদেশ দিতে পারে।",
          "সব লিখে রাখুন: তারিখ, কী ঘটেছে, আঘাতের ছবি, ডাক্তারি কাগজ। কপি বাসার বাইরে বা বিশ্বাসের কারো কাছে রাখুন।",
        ],
        calls: [
          { n: "109", label: "নারী নির্যাতন প্রতিরোধ" },
          { n: "16430", label: "সরকারি আইনি সহায়তা" },
        ],
      },
    ],
  },
};

export function Guides() {
  const { lang, s } = useI18n();
  const nav = useNavigate();
  const d = content[lang === "bn" ? "bn" : "en"];
  const open = typeof location !== "undefined" ? location.hash.slice(1) : "";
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
      <p className="mt-2 text-[17px] leading-relaxed text-ink-2">{d.intro}</p>

      <div className="mt-6 flex flex-col gap-3">
        {d.items.map((g) => (
          <details key={g.id} id={g.id} open={open === g.id} className="surface group px-4 py-1">
            <summary className="flex min-h-14 cursor-pointer list-none items-center justify-between gap-3 text-[18px] font-semibold [&::-webkit-details-marker]:hidden">
              {g.title}
              <span aria-hidden="true" className="text-[22px] text-muted transition-transform group-open:rotate-45">
                +
              </span>
            </summary>
            <ol className="mb-3 mt-1 flex list-decimal flex-col gap-2.5 pl-5 text-[16px] leading-relaxed text-ink-2 marker:font-semibold marker:text-ink">
              {g.steps.map((step) => (
                <li key={step}>{step}</li>
              ))}
            </ol>
            <div className="mb-4 flex flex-wrap gap-2">
              {g.calls.map((c) => (
                <a
                  key={c.n}
                  href={`tel:${c.n}`}
                  className={`flex h-11 items-center gap-2 rounded-full px-4 text-[15px] font-semibold ${
                    c.n === "999" ? "bg-thread text-white" : "bg-brand text-white"
                  }`}
                >
                  <PhoneIcon size={17} />
                  {c.n} <span className="font-normal opacity-85">{c.label}</span>
                </a>
              ))}
            </div>
          </details>
        ))}
      </div>
      <p className="mt-8 text-[14px] leading-relaxed text-muted">{d.note}</p>
    </div>
  );
}
