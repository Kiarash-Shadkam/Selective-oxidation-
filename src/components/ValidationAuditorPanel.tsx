import React, { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, CheckCircle2, ShieldAlert, ShieldCheck, Sparkles, XCircle } from 'lucide-react';
import { SimulationConfig, T_MELT_SI } from '../physics/siliconPhysics';
import { PinnTrainingOptions } from '../physics/pinnEngine';
import { buildValidationIntegrityDossier, ValidationIntegrityDossier } from '../physics/validationIntegrity';

export interface BenchmarkAuditRow {
  id: string;
  citation: string;
  reportedOxideNm: number;
  reportedTempK: number;
  pdeOxideNm: number;
  pdeTempK: number;
  pinnOxideNm: number;
  pinnTempK: number;
  relErrPdePct: number;
}

interface GeminiAuditReport {
  overallVerdict: 'APPROVED_PHYSICALLY_CONSISTENT' | 'CAUTION_SENSITIVITY_GAP' | 'REJECTED_OUT_OF_RANGE' | string;
  authenticityScore: number;
  antiFabricationSummaryFa: string;
  criticalSensitivities: Array<{
    titleFa: string;
    status: 'PASS' | 'WARN' | 'FAIL' | string;
    paperReference: string;
    scientificFindingFa: string;
  }>;
  modelGapsAndRealityNotesFa: string;
  recommendedControlsFa: string[];
  directAnswerFa: string;
}

interface ValidationAuditorPanelProps {
  activeConfig: SimulationConfig;
  timeStepS: number;
  pinnOpts: PinnTrainingOptions;
  benchmarkRows: BenchmarkAuditRow[];
  onDossierChange?: (dossier: ValidationIntegrityDossier | null) => void;
}

export const ValidationAuditorPanel: React.FC<ValidationAuditorPanelProps> = ({
  activeConfig,
  timeStepS,
  pinnOpts,
  benchmarkRows,
  onDossierChange,
}) => {
  const [questionFa, setQuestionFa] = useState('');
  const [isAuditing, setIsAuditing] = useState(false);
  const [auditReport, setAuditReport] = useState<GeminiAuditReport | null>(null);
  const [auditModel, setAuditModel] = useState<string | null>(null);
  const [auditError, setAuditError] = useState<string | null>(null);
  const [coreDossier, setCoreDossier] = useState<ValidationIntegrityDossier | null>(null);

  useEffect(() => {
    let cancelled = false;
    const timer = window.setTimeout(() => {
      if (cancelled) return;
      const computed = buildValidationIntegrityDossier(activeConfig, timeStepS, pinnOpts, []);
      if (!cancelled) setCoreDossier(computed);
    }, 60);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [activeConfig, timeStepS, pinnOpts]);

  const dossier: ValidationIntegrityDossier | null = useMemo(() => {
    if (!coreDossier) return null;
    return {
      ...coreDossier,
      benchmarkSummaries: benchmarkRows.map((b) => ({
        ...b,
        isAtMeltCap: b.pdeTempK >= T_MELT_SI - 1.0,
      })),
    };
  }, [coreDossier, benchmarkRows]);

  useEffect(() => {
    onDossierChange?.(coreDossier);
  }, [coreDossier, onDossierChange]);

  const runAiAudit = async () => {
    if (!dossier) return;
    setIsAuditing(true);
    setAuditError(null);
    try {
      const resp = await fetch('/api/validation-audit', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          dossier,
          userQuestionFa: questionFa.trim() || undefined,
        }),
      });
      const payload = await resp.json();
      if (!resp.ok) {
        throw new Error(payload?.error || `HTTP ${resp.status}`);
      }
      setAuditReport(payload.audit as GeminiAuditReport);
      setAuditModel(payload.model || 'gemini-4-hydrogen');
    } catch (err: unknown) {
      setAuditError(err instanceof Error ? err.message : 'خطا در ارتباط با سرویس ممیزی هوشمند');
    } finally {
      setIsAuditing(false);
    }
  };

  const verdictBadge = (verdict: string) => {
    if (verdict === 'APPROVED_PHYSICALLY_CONSISTENT') {
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-800 bg-emerald-50 border border-emerald-200 px-2.5 py-1 rounded">
          <ShieldCheck className="w-4 h-4" />
          تأیید فیزیکی (بدون داده‌سازی)
        </span>
      );
    }
    if (verdict === 'REJECTED_OUT_OF_RANGE') {
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-rose-800 bg-rose-50 border border-rose-200 px-2.5 py-1 rounded">
          <XCircle className="w-4 h-4" />
          خارج از محدوده مجاز
        </span>
      );
    }
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-amber-800 bg-amber-50 border border-amber-200 px-2.5 py-1 rounded">
        <ShieldAlert className="w-4 h-4" />
        تأیید مشروط / شکاف حساسیت
      </span>
    );
  };

  return (
    <section className="bg-white border border-slate-200 rounded-lg p-5 space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-200 pb-4">
        <div>
          <div className="flex items-center gap-2">
            <Sparkles className="w-4 h-4 text-cyan-700 shrink-0" />
            <h3 className="text-base font-semibold text-slate-900">
              ایجنت هوشمند کنترل و ممیزی فیزیکی اعتبارسنجی (Anti-Fabrication Auditor)
            </h3>
          </div>
          <p className="text-xs text-slate-600 mt-1 max-w-3xl leading-relaxed">
            این ممیز بر خطای مصنوعی پایین تمرکز نمی‌کند؛ بلکه با بررسی آزمون‌های اختلال واقعی (+۱۰٪ توان، حذف Massoud، وابستگی گاف فوتونیکی، استقلال از گام زمانی Δt و اثر ذوب ۱۶۸۷ K) اطمینان می‌دهد که مدل دقیقاً بر پایه فیزیک مقالات کار می‌کند و از هیچ داده ساختگی یا تنظیم موردی استفاده نشده است.
          </p>
        </div>

        <button
          type="button"
          onClick={runAiAudit}
          disabled={isAuditing || !dossier}
          data-testid="run-ai-auditor-btn"
          className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 disabled:opacity-50 rounded-md transition-colors whitespace-nowrap shrink-0"
        >
          <Sparkles className="w-3.5 h-3.5" />
          {isAuditing ? 'در حال ممیزی فیزیکی...' : 'اجرای ممیزی هوشمند اعتبارسنجی'}
        </button>
      </div>

      {/* Deterministic Real-Time Sensitivity & Anti-Tuning Probes */}
      <div className="space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
          <span className="font-semibold text-slate-800">
            آزمون‌های خودکار حساسیت و اصالت فیزیکی (محاسبه زنده روی حل‌گر)
          </span>
          <span className="font-mono text-[11px] text-slate-500" dir="ltr">
            {dossier
              ? `Cp(300K)=${dossier.physicsFingerprint.cp300K} · k(300K)=${dossier.physicsFingerprint.k300K} · PINN Adapt L2=${dossier.pinnWeightingAblation.adaptiveL2Pct}% vs Unif=${dossier.pinnWeightingAblation.uniformL2Pct}%`
              : 'Running physics perturbation probes...'}
          </span>
        </div>

        {dossier ? (
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
            {dossier.sensitivityProbes.map((probe) => (
              <div
                key={probe.id}
                className={`border rounded-md p-3 text-xs ${
                  probe.passed ? 'bg-slate-50/70 border-slate-200' : 'bg-amber-50/70 border-amber-300'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <span className="font-semibold text-slate-900">{probe.labelFa}</span>
                  {probe.passed ? (
                    <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" />
                  ) : (
                    <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0" />
                  )}
                </div>
                <div className="mt-1 font-mono text-[11px] text-cyan-800" dir="ltr">
                  {probe.measuredDeltaStr}
                </div>
                <p className="mt-1.5 text-[11px] text-slate-600 leading-relaxed">{probe.paperRuleFa}</p>
              </div>
            ))}
          </div>
        ) : (
          <div className="bg-slate-50 border border-slate-200 rounded-md p-4 text-xs text-slate-600">
            در حال اجرای زنده آزمون‌های حساسیت فیزیکی (+۱۰٪ توان، Massoud، اثر فوتونیکی و استقلال گام زمانی Δt)...
          </div>
        )}
      </div>

      {/* Researcher Audit Question Input */}
      <div className="flex flex-col sm:flex-row gap-2.5 pt-1">
        <input
          type="text"
          value={questionFa}
          onChange={(e) => setQuestionFa(e.target.value)}
          placeholder="پرسش تخصصی از ایجنت ممیز (اختیاری، مثلاً: علت تفاوت ضخامت با مقاله ۳۵۵nm TOPCon یا پایداری گام زمانی Δt چیست؟)"
          className="flex-1 px-3 py-2 text-xs bg-slate-50 border border-slate-200 rounded-md text-slate-900 focus:outline-none focus:border-cyan-600"
        />
        <button
          type="button"
          onClick={runAiAudit}
          disabled={isAuditing}
          className="px-3.5 py-2 text-xs font-medium text-cyan-800 bg-cyan-50 hover:bg-cyan-100 border border-cyan-200 rounded-md transition-colors whitespace-nowrap shrink-0 disabled:opacity-50"
        >
          ارسال پرونده به ایجنت
        </button>
      </div>

      {auditError && (
        <div className="border border-rose-300 bg-rose-50 text-rose-900 rounded-md p-3 text-xs space-y-1">
          <div className="font-semibold flex items-center gap-1.5">
            <XCircle className="w-4 h-4 shrink-0" />
            خطا در اجرای ممیزی هوشمند سرور:
          </div>
          <p className="font-mono text-[11px]" dir="ltr">
            {auditError}
          </p>
        </div>
      )}

      {auditReport && (
        <div className="border border-slate-200 bg-slate-50/70 rounded-lg p-4 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-3">
            <div className="flex flex-wrap items-center gap-3">
              {verdictBadge(auditReport.overallVerdict)}
              <div className="text-xs font-mono tabular-nums text-slate-700" dir="ltr">
                Physical Integrity Score:{' '}
                <strong className="text-slate-900">{auditReport.authenticityScore} / 100</strong>
              </div>
            </div>
            {auditModel && (
              <span className="text-[11px] font-mono text-slate-500" dir="ltr">
                Audited by {auditModel}
              </span>
            )}
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 text-xs">
            <div className="bg-white border border-slate-200 rounded-md p-3.5 space-y-1.5">
              <div className="font-semibold text-slate-900">ارزیابی عدم داده‌سازی و هم‌راستایی با واقعیت</div>
              <p className="text-slate-700 leading-relaxed">{auditReport.antiFabricationSummaryFa}</p>
              <p className="text-cyan-900 bg-cyan-50/70 border border-cyan-100 rounded p-2 mt-2 leading-relaxed">
                {auditReport.directAnswerFa}
              </p>
            </div>

            <div className="bg-white border border-slate-200 rounded-md p-3.5 space-y-1.5">
              <div className="font-semibold text-slate-900">محدودیت‌های واقعی مدل در برابر شرایط آزمایشگاهی</div>
              <p className="text-slate-700 leading-relaxed">{auditReport.modelGapsAndRealityNotesFa}</p>
            </div>
          </div>

          <div className="space-y-2">
            <div className="text-xs font-semibold text-slate-900">
              چک‌لیست حساسیت‌های بحرانی استخراج‌شده از مقالات
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
              {auditReport.criticalSensitivities.map((item, idx) => (
                <div key={idx} className="bg-white border border-slate-200 rounded-md p-3 text-xs space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-slate-900">{item.titleFa}</span>
                    <span
                      className={`text-[10px] font-mono font-semibold px-1.5 py-0.5 rounded ${
                        item.status === 'PASS'
                          ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                          : item.status === 'FAIL'
                          ? 'bg-rose-50 text-rose-700 border border-rose-200'
                          : 'bg-amber-50 text-amber-700 border border-amber-200'
                      }`}
                      dir="ltr"
                    >
                      {item.status}
                    </span>
                  </div>
                  <div className="text-[11px] font-mono text-slate-500" dir="ltr">
                    {item.paperReference}
                  </div>
                  <p className="text-[11px] text-slate-700 leading-relaxed">{item.scientificFindingFa}</p>
                </div>
              ))}
            </div>
          </div>

          {auditReport.recommendedControlsFa.length > 0 && (
            <div className="bg-white border border-slate-200 rounded-md p-3.5 text-xs space-y-1.5">
              <div className="font-semibold text-slate-900">توصیه‌های کنترلی و عددی ایجنت</div>
              <ul className="list-disc list-inside space-y-1 text-slate-700">
                {auditReport.recommendedControlsFa.map((rec, i) => (
                  <li key={i}>{rec}</li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}
    </section>
  );
};
