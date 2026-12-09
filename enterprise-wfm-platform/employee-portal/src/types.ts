/** DTO shapes mirrored from the gateway's /me/* routes (see backend/gateway/src/modules/selfService.ts, swaps.ts, offers/routes.ts, bids/routes.ts). */

export type Activity = { type: string; startTime: string; endTime: string; startSlot: number; slots: number; color: string };
export type Shift = {
  id: string; day: string; startTime: string; endTime: string; overnight: boolean; startSlot: number; lengthSlots: number; paidHours: number;
  template: string | null; schedule: string; versionId: string; activities: Activity[]; color: string;
  /** The group's time zone (the clock the shift is planned on) and, when this person lives on another clock, the same shift on theirs. */
  zone?: string | null; onYourClock?: { zone: string; day: string; startTime: string; endTime: string; endDay: string; startsEarlier: boolean; startsLater: boolean; endsNextDay: boolean } | null;
};
export type DaySummary = { day: string; shift: Shift | null; published: boolean; timeOff: { id: string; type: string; status: string } | null; swap: { id: string; status: string; kind: string } | null };

export type Profile = {
  employeeId: string; name: string; employeeNumber: string; email: string | null; phone: string | null; extension: string | null; team: string | null; group: string | null;
  timezone: string; employmentType: string; weeklyContractHours: number; nightShiftConsent: boolean; skills: { name: string; proficiency: number }[]; today: string;
};

export type Home = {
  name: string; today: string; timezone: string; todayShift: Shift | null; nextShift: Shift | null; publishedToday: boolean; weekHours: number; weekFrom: string; weekTo: string; payWeekStart: number; unreadNotifications: number;
  pendingTimeOff: number; swapsIncoming: number; swapsMine: number; boardOpen: number; offersOpen: number;
};

export type Notification = { id: number; kind: string; title: string; body: string; data: { screen?: string; id?: string }; createdAt: string; read: boolean };

export type TimeOffType = 'VACATION' | 'SICK' | 'PERSONAL' | 'HOLIDAY' | 'TRAINING' | 'LEAVE' | 'OTHER';
export type TimeOff = {
  id: string; type: TimeOffType; startDate: string; endDate: string; days: number; status: string; reason: string | null;
  decidedBy: string | null; decidedAt: string | null; autoDecided: boolean; decisionNote: string | null; createdAt: string;
  decidedLevel?: 'SUPERVISOR' | 'MANAGER' | null; escalatedAt?: string | null; waitingFor?: { level: 'SUPERVISOR' | 'MANAGER'; names: string[] } | null;
};
export type TimeOffBalance = { type: TimeOffType; entitledDays: number; usedDays: number; remainingDays: number; carriedOverDays?: number; expiredDays?: number; adjustedDays?: number; carryExpiresOn?: string | null; estimated?: boolean };
export type TimeOffRules = { autoApprove: boolean; minNoticeDays: number; maxOffPercent: number };
export type TimeOffCheck = { days: number; blockers: string[]; willBeApprovedAutomatically: boolean; reasonsForReview: string[] };

export type AvailabilityKind = 'AVAILABLE' | 'UNAVAILABLE' | 'PREFERRED';
export type AvailabilityWindow = { dayOfWeek: number; startTime: string; endTime: string; kind: AvailabilityKind };

export type SwapStatus = 'OPEN' | 'PENDING_PARTNER' | 'PENDING_APPROVAL' | 'APPROVED' | 'REJECTED' | 'FAILED' | 'EXPIRED' | 'CANCELLED';
export type Swap = {
  id: string; kind: 'SWAP' | 'GIVEAWAY'; status: SwapStatus; note: string | null; versionId: string; versionName: string;
  requesterId: string; requesterName: string; partnerId: string | null; partnerName: string | null;
  give: { shiftId: string; day: string; startTime: string; endTime: string }; get: { shiftId: string; day: string; startTime: string; endTime: string } | null;
  decisionReason: string | null; decidedBy: string | null; decidedAt: string | null; autoApproved: boolean; checks: unknown;
  decidedLevel?: 'SUPERVISOR' | 'MANAGER' | null; escalatedAt?: string | null; waitingFor?: { level: 'SUPERVISOR' | 'MANAGER'; names: string[] } | null; expiresAt: string | null; createdAt: string; updatedAt: string;
};
export type SwapCandidate = {
  shiftId: string; employeeId: string; name: string; day: string; startTime: string; endTime: string;
  verdict: { ok: boolean; auto: boolean; blockers: string[]; warnings: string[]; extraGapSlots: number; coverageBefore: number; coverageAfter: number };
};

export type OfferStatus = 'QUEUED' | 'INVITED' | 'ACCEPTED' | 'DECLINED' | 'SKIPPED' | 'EXPIRED';
export type Offer = {
  id: string; groupId: string; kind: 'VTO' | 'OVERTIME'; day: string; startTime: string; endTime: string; note: string | null;
  spots: number; filled: number; status: string; closesAt: string | null; createdBy: string; createdAt: string; spotsLeft: number; myStatus: OfferStatus; warnings: string[]; respondedAt: string | null;
};

/** What the Schedule day-detail panel hands off when the person wants to act on a specific day -- carried through
    App -> Requests -> the relevant sub-tab, which pre-fills its form from it instead of starting blank. */
export type RequestPrefill = { tab: 'timeoff'; date?: string; sick?: boolean } | { tab: 'swaps'; shiftId?: string } | { tab: 'opportunities' } | { tab: 'daysoff' };

export type BidPattern = { id: string; name: string; days: string[]; startTime: string; endTime: string; overnight: boolean; paidHours: number; capacity: number; templateName: string | null; fits: boolean; why: string };
export type Bid = {
  id: string; groupId: string; groupName: string; name: string; status: 'OPEN' | 'CLOSED' | 'AWARDED'; method: string; periodStart: string; weeks: number; closesAt: string | null;
  patterns: BidPattern[]; myRanking: string[]; myAward: { patternId: string | null; patternName: string | null; rank: number | null } | null;
};

/** What a team lead may decide from the portal: time-off and swap requests waiting for them. */
export type ApprovalTimeOff = TimeOff & { employeeName: string; team: string | null; teamSize: number; teamOff: number; escalated: boolean };
export type ApprovalSwap = Swap & { warnings: string[]; escalated: boolean };
/** A request about days off: weekends off together for some dates, or a standing rule (days off together each week, weekends off each month). */
export type OffRequestDto = {
  id: string; kind: 'WEEKEND_OFF' | 'STANDING'; startDate: string | null; endDate: string | null; minDaysTogether: number | null; minWeekendsMonth: number | null;
  status: 'REQUESTED' | 'APPROVED' | 'REJECTED' | 'CANCELLED'; reason: string; decidedBy: string | null; decisionNote: string; createdAt: string; escalatedAt?: string | null;
  waitingFor?: { level: 'SUPERVISOR' | 'MANAGER'; names: string[] } | null;
};
export type OffLimits = { own: { daysTogether: number; weekendsMonth: number }; company: { daysTogether: number; weekendsMonth: number }; pack: { daysTogether: number; weekendsMonth: number }; effective: { daysTogether: number; weekendsMonth: number } };
export type ApprovalOff = OffRequestDto & {
  employeeName: string; team: string | null; escalated: boolean;
  context: { weekends: { from: string; to: string }[]; scheduledShifts: number; teamSize: number; teamOff: number } | { now: { daysTogether: number; weekendsMonth: number }; effective: { daysTogether: number; weekendsMonth: number }; after: { daysTogether: number; weekendsMonth: number } } | null;
};
export type Approvals = { access: boolean; timeOff: ApprovalTimeOff[]; swaps: ApprovalSwap[]; offRequests?: ApprovalOff[]; truncated: boolean };
