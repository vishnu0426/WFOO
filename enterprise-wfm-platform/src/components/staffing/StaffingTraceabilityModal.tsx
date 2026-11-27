/**
 * Staffing Traceability Modal
 * Fulfills Section 43: When a user clicks any staffing number (e.g. 47 agents at 14:00),
 * this component displays the complete mathematical derivation from Forecast Volume
 * to Erlang-C offered traffic, Service Goal, Occupancy constraint, and Shrinkage multiplier.
 */

import React from 'react';
import { X, Calculator, ShieldCheck, CheckCircle2, ArrowDown, Info } from 'lucide-react';
import { generateStaffingTraceability } from '../../engine/erlangC';

import { t as tx } from '../../i18n';
interface StaffingTraceabilityModalProps {
  isOpen: boolean;
  onClose: () => void;
  intervalStart: string; // e.g. "14:00"
  volume: number;        // e.g. 580
  ahtSeconds: number;    // e.g. 440
}

export const StaffingTraceabilityModal: React.FC<StaffingTraceabilityModalProps> = ({
  isOpen,
  onClose,
  intervalStart,
  volume,
  ahtSeconds,
}) => {
  if (!isOpen) return null;

  const report = generateStaffingTraceability(`Interval ${intervalStart}`, {
    volume,
    intervalMinutes: 60,
    ahtSeconds,
    targetSlaPercent: 0.8,
    targetSlaSeconds: 20,
    maxOccupancy: 0.85,
    shrinkagePercent: 0.22,
  });

  return (
    <div className="fixed inset-0 z-50 bg-black/40 backdrop-blur-xs flex items-center justify-center p-4">
      <div className="w-full max-w-2xl bg-[#FFFFFF] rounded-lg shadow-2xl border border-[#E5E5E0] overflow-hidden flex flex-col">
        {/* Header */}
        <div className="p-4 border-b border-[#E5E5E0] flex items-center justify-between bg-[#FAFAF8]">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded bg-[#2F7D5A]/10 text-[#2A7553] flex items-center justify-center">
              <Calculator className="w-4 h-4" />
            </div>
            <div>
              <h2 className="text-[16px] font-semibold text-[#171717]">{tx("a.StaffingTraceabilityModal.staffingRequirementTraceability")}</h2>
              <p className="text-[12px] text-[#6B6B6B]">{tx("a.StaffingTraceabilityModal.auditTrailAndErlangC")}{' '}<span className="font-semibold text-[#171717]">{intervalStart}</span>
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="p-1 rounded text-[#6B6B6B] hover:text-[#171717] hover:bg-[#E5E5E0]"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Content Body */}
        <div className="p-6 overflow-y-auto max-h-[75vh] space-y-6">
          {/* Key KPI summary bar */}
          <div className="grid grid-cols-4 gap-3 bg-[#FAFAF8] p-4 rounded-lg border border-[#E5E5E0]">
            <div>
              <div className="text-[11px] text-[#6B6B6B] font-medium uppercase">{tx("a.StaffingTraceabilityModal.forecastVolume")}</div>
              <div className="text-[20px] font-semibold text-[#171717] tabular-nums mt-0.5">{report.volume}</div>
              <div className="text-[11px] text-[#6B6B6B]">calls/interval</div>
            </div>
            <div>
              <div className="text-[11px] text-[#6B6B6B] font-medium uppercase">{tx("a.StaffingTraceabilityModal.averageHandleTime")}</div>
              <div className="text-[20px] font-semibold text-[#171717] tabular-nums mt-0.5">{report.ahtSeconds}s</div>
              <div className="text-[11px] text-[#6B6B6B]">{(report.ahtSeconds / 60).toFixed(1)} mins/call</div>
            </div>
            <div>
              <div className="text-[11px] text-[#6B6B6B] font-medium uppercase">{tx("a.StaffingTraceabilityModal.requiredNetStaff")}</div>
              <div className="text-[20px] font-semibold text-[#171717] tabular-nums mt-0.5">{report.netStaff}</div>
              <div className="text-[11px] text-[#2A7553] font-medium">{tx("a.StaffingTraceabilityModal.onQueueActive")}</div>
            </div>
            <div>
              <div className="text-[11px] text-[#6B6B6B] font-medium uppercase">{tx("a.StaffingTraceabilityModal.requiredGrossStaff")}</div>
              <div className="text-[20px] font-semibold text-[#2A7553] tabular-nums mt-0.5">{report.grossStaff}</div>
              <div className="text-[11px] text-[#6B6B6B]">{tx("a.StaffingTraceabilityModal.rosteredShrinkage")}</div>
            </div>
          </div>

          {/* Derivation Steps */}
          <div>
            <h3 className="text-[13px] font-semibold text-[#171717] mb-3 flex items-center gap-1.5">
              <ShieldCheck className="w-4 h-4 text-[#2A7553]" />
              <span>{tx("a.StaffingTraceabilityModal.stepByStepCapacityCalculation")}</span>
            </h3>

            <div className="space-y-3 font-mono text-[12px] bg-[#FFFFFF] border border-[#E5E5E0] rounded-lg p-4">
              {report.stepByStepDerivation.map((step, idx) => (
                <div key={idx} className="flex items-start gap-2 text-[#525252]">
                  <span className="w-1.5 h-1.5 rounded-full bg-brand mt-1.5 flex-shrink-0"></span>
                  <span className="leading-relaxed">{step}</span>
                </div>
              ))}
            </div>
          </div>

          {/* Breakdown parameters table */}
          <div className="border border-[#E5E5E0] rounded-lg overflow-hidden">
            <table className="w-full text-start text-[13px]">
              <thead className="bg-[#FAFAF8] text-[#6B6B6B] text-[11px] uppercase tracking-wider border-b border-[#E5E5E0]">
                <tr>
                  <th className="p-3">{tx("a.StaffingTraceabilityModal.parameter")}</th>
                  <th className="p-3">{tx("a.StaffingTraceabilityModal.modelSetting")}</th>
                  <th className="p-3">{tx("a.StaffingTraceabilityModal.influenceOnRequiredStaffing")}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E5E5E0] text-[#171717]">
                <tr>
                  <td className="p-3 font-medium">{tx("a.StaffingTraceabilityModal.trafficIntensityA")}</td>
                  <td className="p-3 tabular-nums font-mono">{tx("a.StaffingTraceabilityModal.erlangs", { trafficIntensityErlangs: report.trafficIntensityErlangs })}</td>
                  <td className="p-3 text-[#525252]">{tx("a.StaffingTraceabilityModal.baseInstantaneousWorkloadArrivals")}</td>
                </tr>
                <tr>
                  <td className="p-3 font-medium">{tx("a.StaffingTraceabilityModal.serviceGoalSla")}</td>
                  <td className="p-3 tabular-nums font-mono">{report.serviceGoalString}</td>
                  <td className="p-3 text-[#525252]">{tx("a.StaffingTraceabilityModal.determinesProbabilityOfWaitAnd")}</td>
                </tr>
                <tr>
                  <td className="p-3 font-medium">{tx("a.StaffingTraceabilityModal.targetMaxOccupancy")}</td>
                  <td className="p-3 tabular-nums font-mono">{report.targetOccupancyString}</td>
                  <td className="p-3 text-[#525252]">{tx("a.StaffingTraceabilityModal.enforcesBurnoutCeilingForHigh")}</td>
                </tr>
                <tr>
                  <td className="p-3 font-medium">{tx("a.StaffingTraceabilityModal.operationalShrinkage")}</td>
                  <td className="p-3 tabular-nums font-mono">{report.shrinkageString}</td>
                  <td className="p-3 text-[#525252]">{tx("a.StaffingTraceabilityModal.scalesNetAgentsUpBy", { shrinkageFactor: report.shrinkageFactor })}</td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>

        {/* Footer */}
        <div className="p-3 border-t border-[#E5E5E0] bg-[#FAFAF8] flex items-center justify-between text-[12px]">
          <span className="text-[#6B6B6B]">{tx("a.StaffingTraceabilityModal.engineErlangCNumericalRecurrence")}</span>
          <button
            onClick={onClose}
            className="px-4 py-1.5 rounded bg-brand hover:bg-brand-hover text-white font-medium text-[13px] transition-colors"
          >{tx("a.StaffingTraceabilityModal.done")}</button>
        </div>
      </div>
    </div>
  );
};
