/** "How this works" panels for the Scheduling screens. */
import React from 'react';
import { HelpSection, PageHelp } from '../common/HelpTip';

import { t as tr, tx } from '../../i18n';
const P: Record<string, { title: string; body: React.ReactNode }> = {
  'generate-schedule': {
    title: 'How schedules are built',
    body: (
      <>
        <HelpSection title={tr("a.pageHelp.whatItDoes")}>
          <p>{tr("a.pageHelp.buildsADraftRosterFor")}</p>
        </HelpSection>
        <HelpSection title={tr("a.pageHelp.whatYouChoose")}>
          <p><b>{tr("a.pageHelp.datesAndPayWeek")}</b>{' '}{tr("a.pageHelp.thePeriodToCoverAnd")}</p>
          <p><b>{tr("a.pageHelp.howToBuild")}</b>{' '}{tr("a.pageHelp.followARotationPatternFill")}</p>
          <p><b>{tr("a.pageHelp.howSureToBe")}</b>{' '}{tr("a.pageHelp.aHigherSettingPlansFor")}</p>
        </HelpSection>
        <HelpSection title={tr("a.pageHelp.whatIsAlwaysRespected")}>
          <p>{tr("a.pageHelp.oneShiftADayRest")}</p>
        </HelpSection>
        <HelpSection title={tr("a.pageHelp.afterItRuns")}>
          <p>{tr("a.pageHelp.theResultShowsCoverageAny")}</p>
        </HelpSection>
      </>
    ),
  },
  rotations: {
    title: 'How rotation patterns work',
    body: (
      <>
        <HelpSection title={tr("a.pageHelp.whatAPatternIs")}>
          <p>{tr("a.pageHelp.aRepeatingCycleOfWork")}</p>
        </HelpSection>
        <HelpSection title={tr("a.pageHelp.usingOne")}>
          <p>{tr("a.pageHelp.pickAReadyMadePattern")}</p>
        </HelpSection>
        <HelpSection title={tr("a.pageHelp.theChecks")}>
          <p>{tr("a.pageHelp.theLegalCheckUsesThe")}</p>
        </HelpSection>
      </>
    ),
  },
  'year-plan': {
    title: 'How the year plan works',
    body: (
      <>
        <HelpSection title={tr("a.pageHelp.whatItShows")}>
          <p>{tr("a.pageHelp.aLongScheduleWeekBy")}</p>
        </HelpSection>
        <HelpSection title={tr("a.pageHelp.lockedAndPlannedWeeks")}>
          <p>{tr("a.pageHelp.weeksCloseToTodayAre")}</p>
        </HelpSection>
      </>
    ),
  },
  'schedule-quality': {
    title: 'How to read schedule quality',
    body: (
      <>
        <HelpSection title={tr("a.pageHelp.theScore")}>
          <p>{tr("a.pageHelp.aSingleNumberForHow")}</p>
        </HelpSection>
        <HelpSection title={tr("a.pageHelp.shortages")}>
          <p>{tr("a.pageHelp.showsWhereThereAreToo")}</p>
        </HelpSection>
        <HelpSection title={tr("a.pageHelp.generationReport")}>
          <p>{tr("a.pageHelp.whatHappenedWhenTheSchedule")}</p>
        </HelpSection>
      </>
    ),
  },
  'shift-bidding': {
    title: 'How shift bidding works',
    body: (
      <>
        <HelpSection title={tr("a.pageHelp.theSteps")}>
          <p>{tr("a.pageHelp.offerWeeklyPatternsLetPeople")}</p>
        </HelpSection>
        <HelpSection title={tr("a.pageHelp.fairness")}>
          <p>{tr("a.pageHelp.whenSeveralPeopleWantThe")}</p>
        </HelpSection>
      </>
    ),
  },
};

export const schedulingHelp = (key: string): React.ReactNode => {
  const h = P[key];
  return h ? <PageHelp title={tx(h.title)}>{h.body}</PageHelp> : undefined;
};
