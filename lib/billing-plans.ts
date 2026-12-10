export type BillingCycle = 'monthly' | 'annual';
export type PlanKey = 'free' | 'pro' | 'business' | 'enterprise';
export type CreditPackKey = 'starter' | 'growth' | 'scale';
export const FREE_FILE_LIMIT_MB = 250;
export const FREE_SUBTITLE_MINUTES = 10;

export type PlanFeatureKey =
  | 'rooms'
  | 'captions'
  | 'aiNotes'
  | 'recording'
  | 'files'
  | 'livestream'
  | 'whiteboard'
  | 'adminControls';

export type BillingPlan = {
  key: PlanKey;
  title: string;
  badge: string;
  description: string;
  audience: string;
  monthlyInr: number | null;
  annualInr: number | null;
  includedCredits: number | null;
  monthlyRooms: number | null;
  maxMeetingMinutes: number | null;
  seats: number | null;
  maxParticipants: number | null;
  storageGb: number | null;
  recording: { monthlyMinutes: number; maxSessionMinutes: number; storageGb: number; retentionDays: number };
  recommended?: boolean;
  features: Record<PlanFeatureKey, boolean>;
  highlights: string[];
  limits: {
    meetingMinutes: string;
    monthlyRooms: string;
    participants: string;
    seats: string;
    credits: string;
    captions: string;
    summaries: string;
    recordings: string;
    storage: string;
    fileSharing: string;
    livestreams: string;
    whiteboards: string;
    adminControls: string;
  };
  profit: {
    assumedVariableCostInr: number | null;
    gatewayFeeInr: number | null;
    netBeforeFixedCostsInr: number | null;
    grossMarginPercent: number | null;
  };
};

export type CreditPack = {
  key: CreditPackKey;
  title: string;
  credits: number;
  amountInr: number;
  description: string;
  profit: BillingPlan['profit'];
};

const RAZORPAY_EFFECTIVE_FEE_RATE = 0.0236;
const VARIABLE_COST_PER_CREDIT_INR = 0.18;
const MONTHLY_SUPPORT_RESERVE_INR: Record<Exclude<PlanKey, 'enterprise'>, number> = {
  free: 0,
  pro: 120,
  business: 360,
};

function envNumber(name: string, fallback: number) {
  void name;
  return fallback;
}

function calculateProfit(monthlyPrice: number | null, includedCredits: number | null, planKey?: Exclude<PlanKey, 'enterprise'>) {
  if (monthlyPrice == null || includedCredits == null) {
    return {
      assumedVariableCostInr: null,
      gatewayFeeInr: null,
      netBeforeFixedCostsInr: null,
      grossMarginPercent: null,
    };
  }

  const recordingReserve = planKey ? ({ free: 35, pro: 200, business: 650 }[planKey]) : 0;
  const variableCost = Math.round(includedCredits * VARIABLE_COST_PER_CREDIT_INR) + recordingReserve;
  const gatewayFee = Math.round(monthlyPrice * RAZORPAY_EFFECTIVE_FEE_RATE);
  const reserve = planKey ? MONTHLY_SUPPORT_RESERVE_INR[planKey] : 0;
  const netBeforeFixedCosts = monthlyPrice - variableCost - gatewayFee - reserve;

  return {
    assumedVariableCostInr: variableCost + reserve,
    gatewayFeeInr: gatewayFee,
    netBeforeFixedCostsInr: netBeforeFixedCosts,
    grossMarginPercent: monthlyPrice > 0 ? Math.round((netBeforeFixedCosts / monthlyPrice) * 100) : null,
  };
}

function calculatedTopUpProfit(amountInr: number, credits: number) {
  const variableCost = Math.round(credits * VARIABLE_COST_PER_CREDIT_INR);
  const gatewayFee = Math.round(amountInr * RAZORPAY_EFFECTIVE_FEE_RATE);
  const netBeforeFixedCosts = amountInr - variableCost - gatewayFee;

  return {
    assumedVariableCostInr: variableCost,
    gatewayFeeInr: gatewayFee,
    netBeforeFixedCostsInr: netBeforeFixedCosts,
    grossMarginPercent: Math.round((netBeforeFixedCosts / amountInr) * 100),
  };
}

const freeCredits = envNumber('FREE_PLAN_MINUTES', 0);
const proCredits = envNumber('PRO_PLAN_MINUTES', 1800);
const businessCredits = envNumber('PREMIUM_PLAN_MINUTES', 6000);

export const BILLING_PLANS: BillingPlan[] = [
  {
    key: 'free',
    title: 'Free',
    badge: 'Start',
    description: 'A generous no-cost workspace for classes, catch-ups, and trying Melanam.',
    audience: 'For personal calls and teams getting started.',
    monthlyInr: 0,
    annualInr: 0,
    includedCredits: freeCredits,
    monthlyRooms: null,
    maxMeetingMinutes: 180,
    seats: 1,
    maxParticipants: 120,
    storageGb: 1,
    recording: { monthlyMinutes: 300, maxSessionMinutes: 180, storageGb: 5, retentionDays: 7 },
    features: {
      rooms: true,
      captions: true,
      aiNotes: false,
      recording: true,
      files: true,
      livestream: false,
      whiteboard: true,
      adminControls: false,
    },
    highlights: ['3-hour meetings at no cost', '120 people can join each meeting', '5 hours of server recording each month', 'File, media, and document sharing'],
    limits: {
      meetingMinutes: '3 hours per room',
      monthlyRooms: 'Unlimited rooms',
      participants: '120 participants per meeting',
      seats: '1 workspace seat',
      credits: 'No paid credits included',
      captions: `${FREE_SUBTITLE_MINUTES} minutes of subtitles per meeting`,
      summaries: 'Not included',
      recordings: '5 hours/month / 3 hours per recording / 5 GB / 7-day retention',
      storage: '1 GB workspace storage',
      fileSharing: `${FREE_FILE_LIMIT_MB} MB per file, media, or document upload`,
      livestreams: 'Not included',
      whiteboards: '1 Excalidraw board per meeting',
      adminControls: 'Not included',
    },
    profit: calculateProfit(0, freeCredits, 'free'),
  },
  {
    key: 'pro',
    title: 'Pro',
    badge: 'Most teams',
    description: 'The core paid plan for serious meetings, AI notes, recordings, and follow-up work.',
    audience: 'For professionals, creators, and small teams.',
    monthlyInr: 799,
    annualInr: 8590,
    includedCredits: proCredits,
    monthlyRooms: null,
    maxMeetingMinutes: 1440,
    seats: 25,
    maxParticipants: 250,
    storageGb: 50,
    recording: { monthlyMinutes: 1800, maxSessionMinutes: 360, storageGb: 50, retentionDays: 30 },
    recommended: true,
    features: {
      rooms: true,
      captions: true,
      aiNotes: true,
      recording: true,
      files: true,
      livestream: false,
      whiteboard: true,
      adminControls: false,
    },
    highlights: ['24-hour meetings', 'AI summaries and action items', '30 hours of server recording each month', '1 GB file, media, and document uploads'],
    limits: {
      meetingMinutes: '24 hours per room',
      monthlyRooms: 'Unlimited rooms',
      participants: '250 participants per meeting',
      seats: '25 workspace seats',
      credits: `${proCredits} credits per month`,
      captions: 'Live captions and transcript credits',
      summaries: 'AI meeting notes included',
      recordings: '30 hours/month / 6 hours per recording / 50 GB / 30-day retention',
      storage: '50 GB workspace storage',
      fileSharing: '1 GB per file, media, or document upload',
      livestreams: 'Upgrade to Business',
      whiteboards: 'Unlimited Excalidraw boards',
      adminControls: 'Basic member controls',
    },
    profit: calculateProfit(799, proCredits, 'pro'),
  },
  {
    key: 'business',
    title: 'Business',
    badge: 'Scale',
    description: 'Higher limits plus admin controls for organizations that run classes and client meetings every day.',
    audience: 'For institutes, agencies, and operating teams.',
    monthlyInr: 2499,
    annualInr: 26990,
    includedCredits: businessCredits,
    monthlyRooms: null,
    maxMeetingMinutes: 2880,
    seats: 100,
    maxParticipants: 600,
    storageGb: 250,
    recording: { monthlyMinutes: 6000, maxSessionMinutes: 720, storageGb: 250, retentionDays: 90 },
    features: {
      rooms: true,
      captions: true,
      aiNotes: true,
      recording: true,
      files: true,
      livestream: true,
      whiteboard: true,
      adminControls: true,
    },
    highlights: ['48-hour meetings', 'YouTube livestreaming', '100 hours of server recording each month', '5 GB file, media, and document uploads'],
    limits: {
      meetingMinutes: '48 hours per room',
      monthlyRooms: 'Unlimited rooms',
      participants: '600 participants per meeting',
      seats: '100 workspace seats',
      credits: `${businessCredits} credits per month`,
      captions: 'Team caption credits',
      summaries: 'Advanced AI notes and tasks',
      recordings: '100 hours/month / 12 hours per recording / 250 GB / 90-day retention',
      storage: '250 GB workspace storage',
      fileSharing: '5 GB per file, media, or document upload',
      livestreams: 'YouTube livestreaming included',
      whiteboards: 'Unlimited Excalidraw boards and templates',
      adminControls: 'Plan, member, and policy controls',
    },
    profit: calculateProfit(2499, businessCredits, 'business'),
  },
  {
    key: 'enterprise',
    title: 'Enterprise',
    badge: 'Custom',
    description: 'Custom limits, private deployment, SSO, security review, and dedicated support.',
    audience: 'For large organizations and compliance-sensitive deployments.',
    monthlyInr: null,
    annualInr: null,
    includedCredits: null,
    monthlyRooms: null,
    maxMeetingMinutes: null,
    seats: null,
    maxParticipants: null,
    storageGb: null,
    recording: { monthlyMinutes: 18000, maxSessionMinutes: 1440, storageGb: 1000, retentionDays: 365 },
    features: {
      rooms: true,
      captions: true,
      aiNotes: true,
      recording: true,
      files: true,
      livestream: true,
      whiteboard: true,
      adminControls: true,
    },
    highlights: ['Custom credits', 'SSO and audit support', 'Dedicated onboarding', 'Private deployment options'],
    limits: {
      meetingMinutes: 'Custom',
      monthlyRooms: 'Custom',
      participants: 'Custom',
      seats: 'Custom',
      credits: 'Custom',
      captions: 'Custom',
      summaries: 'Custom',
      recordings: '300 hours/month / 24 hours per recording / 1 TB / 365-day retention',
      storage: 'Custom',
      fileSharing: 'Custom',
      livestreams: 'Custom',
      whiteboards: 'Custom',
      adminControls: 'Custom',
    },
    profit: calculateProfit(null, null),
  },
];

export const CREDIT_PACKS: CreditPack[] = [
  {
    key: 'starter',
    title: 'Starter credits',
    credits: 300,
    amountInr: 299,
    description: 'For a few extra AI summaries or caption sessions. Recording has its own allowance.',
    profit: calculatedTopUpProfit(299, 300),
  },
  {
    key: 'growth',
    title: 'Growth credits',
    credits: 1200,
    amountInr: 999,
    description: 'Best value for weekly classes and recurring client calls.',
    profit: calculatedTopUpProfit(999, 1200),
  },
  {
    key: 'scale',
    title: 'Scale credits',
    credits: 3600,
    amountInr: 2499,
    description: 'A larger reserve for busy teams and event weeks.',
    profit: calculatedTopUpProfit(2499, 3600),
  },
];

export const BILLING_PLAN_MAP = Object.fromEntries(BILLING_PLANS.map((plan) => [plan.key, plan])) as Record<PlanKey, BillingPlan>;
export const CREDIT_PACK_MAP = Object.fromEntries(CREDIT_PACKS.map((pack) => [pack.key, pack])) as Record<CreditPackKey, CreditPack>;

export function getPlanPrice(planKey: PlanKey, cycle: BillingCycle) {
  const plan = BILLING_PLAN_MAP[planKey];
  if (!plan) return null;
  return cycle === 'annual' ? plan.annualInr : plan.monthlyInr;
}

export function formatInr(value: number | null) {
  if (value == null) return 'Custom';
  return `Rs. ${new Intl.NumberFormat('en-IN').format(value)}`;
}

export function getAnnualSavings(planKey: PlanKey) {
  const plan = BILLING_PLAN_MAP[planKey];
  if (!plan?.monthlyInr || !plan?.annualInr) return 0;
  return plan.monthlyInr * 12 - plan.annualInr;
}

export function getIncludedCredits(planKey: PlanKey) {
  return BILLING_PLAN_MAP[planKey]?.includedCredits ?? 0;
}

export function getCreditPackAmount(packKey: CreditPackKey) {
  return CREDIT_PACK_MAP[packKey]?.amountInr ?? null;
}

export function getPayAsYouGoRatePerHour() {
  return envNumber('PAYG_RATE_INR_PER_HOUR', 59);
}

export function getPlanRank(planKey: PlanKey) {
  const ranks: Record<PlanKey, number> = {
    free: 0,
    pro: 1,
    business: 2,
    enterprise: 3,
  };

  return ranks[planKey] ?? 0;
}

export type DisplayCurrency = 'GBP' | 'INR';
// Display estimate: https://open.er-api.com/v6/latest/GBP, updated 2026-10-12.
export const INR_PER_GBP = 126.669949;
export function formatPrice(valueInr: number | null, currency: DisplayCurrency = 'GBP') {
  if (valueInr == null) return 'Custom';
  if (currency === 'INR') return formatInr(valueInr);
  return new Intl.NumberFormat('en-GB', { style: 'currency', currency: 'GBP' }).format(valueInr / INR_PER_GBP);
}

const monthlyGbpPrices: Partial<Record<PlanKey, number>> = {
  pro: 6.99,
  business: 19.99,
};

const creditPackGbpPrices: Record<CreditPackKey, number> = {
  starter: 2.99,
  growth: 7.99,
  scale: 19.99,
};

export function getDisplayCreditPackPrice(packKey: CreditPackKey, currency: DisplayCurrency) {
  if (currency === 'GBP') {
    return new Intl.NumberFormat('en-GB', { style: 'currency', currency: 'GBP' }).format(creditPackGbpPrices[packKey]);
  }
  return formatPrice(CREDIT_PACK_MAP[packKey].amountInr, currency);
}

export function getDisplayPlanPrice(planKey: PlanKey, cycle: BillingCycle, currency: DisplayCurrency) {
  if (currency === 'GBP' && cycle === 'monthly' && monthlyGbpPrices[planKey] != null) {
    return new Intl.NumberFormat('en-GB', { style: 'currency', currency: 'GBP' }).format(monthlyGbpPrices[planKey]);
  }
  return formatPrice(getPlanPrice(planKey, cycle), currency);
}

export function getDisplayAnnualSavings(planKey: PlanKey, currency: DisplayCurrency) {
  if (currency === 'INR') return formatPrice(getAnnualSavings(planKey), currency);
  const annualPrice = getPlanPrice(planKey, 'annual');
  const monthlyPrice = monthlyGbpPrices[planKey] ?? ((getPlanPrice(planKey, 'monthly') ?? 0) / INR_PER_GBP);
  return new Intl.NumberFormat('en-GB', { style: 'currency', currency: 'GBP' }).format(
    Math.max(0, monthlyPrice * 12 - (annualPrice ?? 0) / INR_PER_GBP),
  );
}
