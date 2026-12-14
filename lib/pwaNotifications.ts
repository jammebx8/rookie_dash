export type NotificationTrigger =
  | "inactive_24h"
  | "inactive_48h"
  | "inactive_72h"
  | "inactive_5d"
  | "inactive_7d"
  | "daily_mission"
  | "new_mock_test"
  | "accuracy_improvement"
  | "unfinished_test";

export type BuddyId = "1" | "2" | "3" | "4" | "5" | "6";

export interface BuddyVoiceMeta {
  id: BuddyId;
  name: string;
  tag: string;
}

export const BUDDY_VOICES: Record<BuddyId, BuddyVoiceMeta> = {
  "1": { id: "1", name: "Jeetu Bhaiya", tag: "Jeetu Bhaiya · Rookie" },
  "2": { id: "2", name: "Riya",         tag: "Riya · Rookie" },
  "3": { id: "3", name: "Rei",          tag: "Rei · Rookie" },
  "4": { id: "4", name: "Ritu",         tag: "Ritu · Rookie" },
  "5": { id: "5", name: "Shreya",       tag: "Shreya · Rookie" },
  "6": { id: "6", name: "Neha",         tag: "Neha · Rookie" },
};

export const TRIGGER_LABELS: Record<NotificationTrigger, string> = {
  inactive_24h:         "24 hours inactive",
  inactive_48h:         "48 hours inactive",
  inactive_72h:         "72 hours inactive",
  inactive_5d:          "5 days inactive",
  inactive_7d:          "7 days inactive",
  daily_mission:        "Daily mission",
  new_mock_test:        "New mock test",
  accuracy_improvement: "Accuracy improvement",
  unfinished_test:      "Unfinished test",
};

export const ALL_TRIGGERS: NotificationTrigger[] = [
  "inactive_24h",
  "inactive_48h",
  "inactive_72h",
  "inactive_5d",
  "inactive_7d",
  "daily_mission",
  "new_mock_test",
  "accuracy_improvement",
  "unfinished_test",
];

export const TRIGGER_DEFAULT_URL: Record<NotificationTrigger, string> = {
  inactive_24h:         "/QuestionViewer?mode=daily",
  inactive_48h:         "/QuestionViewer?mode=daily",
  inactive_72h:         "/home",
  inactive_5d:          "/home",
  inactive_7d:          "/explore",
  daily_mission:        "/QuestionViewer?mode=daily",
  new_mock_test:        "/tests",
  accuracy_improvement: "/practice",
  unfinished_test:      "/tests",
};

const TRIGGER_VARIANTS: Record<
  NotificationTrigger,
  { core: string[]; byBuddy: Record<BuddyId, string[]> }
> = {
  inactive_24h: {
    core: [
      "Your daily practice is waiting. Solve 5 questions today and keep your preparation moving.",
      "Five focused questions today keeps your concepts fresh. Ready for today's set?",
    ],
    byBuddy: {
      "1": [
        "Dekho, roz ke 5 questions hi momentum banate hain. Aaj ka set ready hai — 10 min nikaal lo.",
        "Ek din gap mat hone do. Bas 5 questions solve karo aaj, preparation track pe rahegi.",
      ],
      "2": [
        "Quick check-in — 5 PYQs today keeps your streak moving. Easy 10-minute session.",
        "Aaj ke 5 questions pending hain. Simple hai, let's knock them out quickly.",
      ],
      "3": [
        "Consistency compounds quietly. Five focused questions today is enough to stay sharp.",
        "Your 5 daily questions are waiting. Ten calm minutes will keep your rhythm intact.",
      ],
      "4": [
        "Aaj ka 5-question practice set ready hai. 10 minute me ho jayega — chalo shuru karein.",
        "Chhota daily rep hi bada difference laata hai. Solve 5 questions on Rookie today.",
      ],
      "5": [
        "5 targeted questions today keeps recall steady. Pick up your daily set when ready.",
        "Daily practice is queued. Ten focused minutes today protects your weekly accuracy.",
      ],
      "6": [
        "5 fresh questions are waiting for you today. Great time to lock in one quick session.",
        "Keep your study flow moving — today's 5-question practice is ready.",
      ],
    },
  },
  inactive_48h: {
    core: [
      "Haven't practised in a while? Start with just 5 questions today.",
      "Two days off happens — jump back in with a quick 5-question warm-up.",
    ],
    byBuddy: {
      "1": [
        "Do din ka break ho gaya, koi baat nahi. Aaj sirf 5 questions se wapas flow pakad lo.",
        "Tension mat lo agar 2 din miss ho gaye. Bas 5 easy-medium PYQs laga ke restart karo.",
      ],
      "2": [
        "2 days without practice — no stress. Start light with just 5 questions today.",
        "Backlog ke baare me mat socho, bas aaj ke 5 questions open karo. Momentum aa jayega.",
      ],
      "3": [
        "Two quiet days. Reset your rhythm cleanly with just 5 focused questions today.",
        "No need for a marathon session — 5 questions today gets you moving again.",
      ],
      "4": [
        "2 din se practice miss hui hai, chalo aaj bas 5 questions se dubara start karte hain.",
        "Restart hamesha simple hota hai — 5 questions today and you're right back in rhythm.",
      ],
      "5": [
        "Two days since your last session. Do a crisp 5-question set to refresh recall.",
        "Start small today: 5 questions is enough to get your preparation moving again.",
      ],
      "6": [
        "Missed a couple of days? No worries — start fresh with 5 quick questions today.",
        "Pick one small win today: solve 5 questions and clear any tricky step.",
      ],
    },
  },
  inactive_72h: {
    core: [
      "Your JEE preparation needs consistency. Take 10 minutes and get back on track.",
      "Three days away — 10 focused minutes today will rebuild your momentum.",
    ],
    byBuddy: {
      "1": [
        "Preparation me consistency sabse badi cheez hai. Bas 10 minute do aaj aur track pe aao.",
        "Teen din ho gaye pen chalaye hue. Zyada nahi, sirf 10 minute ka practice session kar lo.",
      ],
      "2": [
        "Three days off — time for a 10-minute reset. Pick any chapter and solve a few PYQs.",
        "Consistency beats cramming. Take 10 minutes right now and get back on track.",
      ],
      "3": [
        "Three days away dulls recall. Ten quiet minutes of practice today brings it right back.",
        "Stay steady. Take 10 minutes today to solve a few questions and rebuild your cadence.",
      ],
      "4": [
        "Consistency hi rank banati hai. Bas 10 minute nikaalo aaj aur wapas track pe aa jao.",
        "3 din ka gap lamba mat hone do — 10 minutes of practice today will feel great.",
      ],
      "5": [
        "Three days inactive. A focused 10-minute session now prevents formula decay.",
        "Regain consistency with 10 structured minutes on a chapter you already know.",
      ],
      "6": [
        "It's been 3 days — take 10 minutes to solve a few PYQs and rebuild your flow.",
        "Short daily sessions beat long gaps. Spend 10 minutes practicing on Rookie today.",
      ],
    },
  },
  inactive_5d: {
    core: [
      "Your next practice session is waiting. Pick up where you left off.",
      "Five days since your last solve — your recent chapter is ready right where you stopped.",
    ],
    byBuddy: {
      "1": [
        "Jahan chhoda tha wahin se start karo. Tumhara next practice session wait kar raha hai.",
        "Paanch din ho gaye — ek chapter kholo aur wahin se 5-10 sawaal laga lo.",
      ],
      "2": [
        "Your last chapter is still waiting for you. Jump back in and pick up where you left off.",
        "5 days away — no overthinking. Tap in and finish a few questions from your last topic.",
      ],
      "3": [
        "Everything is right where you left it. Resume your next practice session when ready.",
        "Pick up where you stopped five days ago — one short session restores your pace.",
      ],
      "4": [
        "Jahan chhoda tha wahin se continue karte hain. Your next practice session is ready.",
        "5 din ka gap break karne ka best tareeka: open your last chapter and solve 5 questions.",
      ],
      "5": [
        "Resume from your last chapter today. Short recall right now saves re-learning later.",
        "Your next practice session is queued. Pick up where you left off.",
      ],
      "6": [
        "Ready to jump back in? Your last practice topic is waiting right where you left it.",
        "Pick up where you stopped — even 5 solved questions today counts.",
      ],
    },
  },
  inactive_7d: {
    core: [
      "It's not too late to get back on track. Start a fresh practice session today.",
      "A fresh week, a clean start. Open Rookie for 5 quick questions today.",
    ],
    byBuddy: {
      "1": [
        "Ek hafte ka gap ho gaya, par der nahi hui hai. Aaj ek fresh practice session start karo.",
        "Purane gap ko bhool jao — aaj se dubara 5 questions daily shuru karte hain.",
      ],
      "2": [
        "A week off doesn't erase your prep. Start a fresh session today — just 5 questions.",
        "Not too late at all. Reset today with one clean practice set on Rookie.",
      ],
      "3": [
        "One week away, clean slate today. Start a calm, fresh practice session now.",
        "Progress restarts the moment you solve the first question. Begin a fresh set today.",
      ],
      "4": [
        "Der bilkul nahi hui hai. Aaj ek fresh practice session ke saath wapas track pe aate hain.",
        "Fresh start today — pick your strongest subject and solve 5 questions.",
      ],
      "5": [
        "Seven days away. Start fresh today with 5 questions from a high-weightage chapter.",
        "Reset your routine today. One focused session is enough to get back on track.",
      ],
      "6": [
        "Ready for a fresh start? Jump into a short practice session today and get back on track.",
        "It's never too late to restart consistency — begin with 5 questions today.",
      ],
    },
  },
  daily_mission: {
    core: [
      "Your 5 questions for today are ready!",
      "Today's 5-question practice mission is live. Ready when you are.",
    ],
    byBuddy: {
      "1": [
        "Aaj ke 5 questions ready hain. 10 minute me solve karke apna target complete karo.",
        "Dekho, aaj ka 5-question mission aa gaya hai — pen uthao aur nipta do.",
      ],
      "2": [
        "Your 5 questions for today are ready! Quick 10-minute run to hit today's goal.",
        "Daily mission is live — 5 fresh PYQs picked for your prep today.",
      ],
      "3": [
        "Today's 5 questions are queued. Clear them with calm focus whenever you're ready.",
        "Your 5-question daily mission is ready. Steady progress, one set at a time.",
      ],
      "4": [
        "Aaj ke 5 questions ready hain! Let's complete today's mission together.",
        "Your 5 questions for today are ready — hit today's target in under 10 minutes.",
      ],
      "5": [
        "Today's 5 questions are ready. Complete your daily mission to lock in today's streak.",
        "Daily 5-question set is live. Focus on accuracy over speed.",
      ],
      "6": [
        "Your 5 questions for today are ready! Dive in and check every step carefully.",
        "Today's 5-question practice set is waiting — let's hit your daily goal.",
      ],
    },
  },
  new_mock_test: {
    core: [
      "A new JEE Main mock test is available. Test your preparation.",
      "Ready to benchmark your prep? Sit a fresh PYQ mock shift on Rookie.",
    ],
    byBuddy: {
      "1": [
        "Naya mock test available hai. Real exam jaisa baith ke apni preparation check karo.",
        "Practice ke baad test dena zaroori hai — a new mock test is ready for you.",
      ],
      "2": [
        "A new mock test is live on Rookie. Good time to test your speed and accuracy.",
        "Check where you stand — sit a fresh PYQ mock test today.",
      ],
      "3": [
        "A new mock test is ready. Simulate exam conditions and review what needs work.",
        "Test your preparation calmly with a fresh mock paper on Rookie.",
      ],
      "4": [
        "Naya mock test available hai! Sit a timed paper and see your real-exam score.",
        "Time to test your prep — a fresh mock test is ready whenever you are.",
      ],
      "5": [
        "A new mock test is available. Use it to audit your time management and accuracy.",
        "Benchmark your current level with a fresh mock test in the Tests tab.",
      ],
      "6": [
        "A new mock test is available on Rookie — great way to spot weak chapters early.",
        "Test your preparation today with a full mock shift and instant analysis.",
      ],
    },
  },
  accuracy_improvement: {
    core: [
      "Your accuracy has improved this week. Keep it going!",
      "Nice progress — your accuracy is up this week. Keep the streak going today.",
    ],
    byBuddy: {
      "1": [
        "Badhiya! Is week tumhari accuracy improve hui hai. Bas yahi rhythm banaye rakho.",
        "Silly mistakes kam ho rahi hain — your accuracy jumped this week. Keep going.",
      ],
      "2": [
        "Your accuracy improved this week! Keep that momentum going with a quick set today.",
        "Solid improvement this week — accuracy is trending up. Keep it going!",
      ],
      "3": [
        "Noticeable improvement in your accuracy this week. Quiet focus is paying off.",
        "Your accuracy moved up this week. Stay steady with another focused session today.",
      ],
      "4": [
        "Is week tumhari accuracy up hai! Keep it going with a quick practice set today.",
        "Your accuracy improved this week — all that consistent solving is working.",
      ],
      "5": [
        "Weekly accuracy is up. Reinforce the gain with 5 targeted questions today.",
        "Your accuracy improved this week. Maintain precision in today's session.",
      ],
      "6": [
        "Your accuracy improved this week! Keep building on it with a few fresh questions today.",
        "Great progress on accuracy this week — keep your concepts sharp today.",
      ],
    },
  },
  unfinished_test: {
    core: [
      "You haven't completed your test yet. Continue where you left off.",
      "Your test session is still open — jump back in and finish strong.",
    ],
    byBuddy: {
      "1": [
        "Tumhara test abhi adhoora hai. Wapas aao aur jahan chhoda tha wahin se complete karo.",
        "Test beech me mat chhodo — finish your open test to see your full analysis.",
      ],
      "2": [
        "You still have an unfinished test waiting. Jump back in and wrap it up.",
        "Your test isn't submitted yet — continue where you left off and check your score.",
      ],
      "3": [
        "An unfinished test is waiting. Resume calmly and complete the remaining questions.",
        "Finish what you started — your open test session is ready to resume.",
      ],
      "4": [
        "Tumhara test abhi complete nahi hua hai. Continue where you left off and lock in your score.",
        "Open test waiting! Wrap up the remaining questions to get your detailed review.",
      ],
      "5": [
        "You have an incomplete test. Finish it now so you can review your mistakes.",
        "Resume your unfinished test to record your final accuracy and timing.",
      ],
      "6": [
        "You haven't completed your test yet — jump back in and finish the remaining questions.",
        "Your open test is ready to resume whenever you have a few minutes.",
      ],
    },
  },
};

export function normalizeBuddyId(raw?: string | null): BuddyId {
  if (raw && raw in BUDDY_VOICES) return raw as BuddyId;
  return "4";
}

export function pickNotificationCopy(params: {
  trigger: NotificationTrigger;
  buddyId?: string | null;
  exam?: string | null;
  seedIndex?: number;
  excludeVariantIndex?: number | null;
  targetUrl?: string | null;
}): {
  title: string;
  body: string;
  variantIndex: number;
  buddyId: BuddyId;
  buddyName: string;
  url: string;
} {
  const buddyId = normalizeBuddyId(params.buddyId);
  const buddy = BUDDY_VOICES[buddyId];
  const group = TRIGGER_VARIANTS[params.trigger];
  const pool = [...group.core, ...group.byBuddy[buddyId]];

  let variantIndex = Math.abs(params.seedIndex ?? 0) % pool.length;
  if (
    params.excludeVariantIndex != null &&
    pool.length > 1 &&
    variantIndex === params.excludeVariantIndex
  ) {
    variantIndex = (variantIndex + 1) % pool.length;
  }

  let body = pool[variantIndex];
  if (params.exam && /neet/i.test(params.exam)) {
    body = body.replace(/\bJEE Main\b/g, "NEET").replace(/\bJEE\b/g, "NEET");
  }

  const title = variantIndex === 0 ? "Rookie.AI" : buddy.tag;
  return {
    title,
    body,
    variantIndex,
    buddyId,
    buddyName: buddy.name,
    url: params.targetUrl || TRIGGER_DEFAULT_URL[params.trigger],
  };
}
