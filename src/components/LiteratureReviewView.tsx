import React, { useState } from 'react';
import { FileText, FolderArchive, SlidersHorizontal } from 'lucide-react';
import {
  SIMULATION_METHODS_SYNTHESIS,
  WEIGHTING_RECOMMENDATIONS,
} from '../data/literatureData';
import {
  OXIDE_CONTROLLABILITY_FACTORS,
  PROCESS_WALKTHROUGH_STAGES,
} from '../data/processWalkthroughData';
import { exportLiteratureProcessWordDocx } from '../utils/literatureWordExporter';
import { exportCompleteDocumentationPackageZip } from '../utils/literaturePackageExporter';
import { METHOD_REMEDIATIONS_UPGRADES } from '../utils/validationReportExporter';

export const LiteratureReviewView: React.FC = () => {
  const [isExportingDocx, setIsExportingDocx] = useState(false);
  const [isExportingPkg, setIsExportingPkg] = useState(false);
  const [docxStatusFa, setDocxStatusFa] = useState<string | null>(null);

  const handleDownloadWord = async () => {
    setIsExportingDocx(true);
    setDocxStatusFa(null);
    try {
      await exportLiteratureProcessWordDocx();
      setDocxStatusFa('فایل Word جامع (.docx) شامل تمام مراحل، واکنش‌ها، معادلات، جدول کنترل ضخامت و ارتقاهای حل‌گر تولید و دانلود شد.');
    } finally {
      setIsExportingDocx(false);
    }
  };

  const handleDownloadCompletePackage = async () => {
    setIsExportingPkg(true);
    setDocxStatusFa(null);
    try {
      const res = await exportCompleteDocumentationPackageZip();
      setDocxStatusFa(
        `پکیج ساختاریافته مستندات کامل، معادلات فیزیکی و داده‌های استخراج‌شده ${res.paperCount} مقاله (${res.totalFiles} فایل شامل Word، Markdown، XeLaTeX، CSV/JSON و ${res.pythonFiles} ماژول PyTorch) دانلود شد.`
      );
    } finally {
      setIsExportingPkg(false);
    }
  };

  return (
    <div className="max-w-7xl mx-auto px-6 py-8 space-y-10">
      {/* Page Title & Structured Documentation Exports */}
      <div className="space-y-4 border-b border-slate-200 pb-6">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <h1 className="text-xl font-semibold text-slate-900">
              مرور مقالات، فیزیک مرحله‌به‌مرحله فرآیند و راهنمای کنترل ضخامت اکسید
            </h1>
            <p className="text-sm text-slate-600 mt-1 max-w-4xl">
              تشریح کامل فرآیند اکسیداسیون انتخابی سیلیکون با لیزر از لحظه صفر تابش تا تثبیت نهایی، تمامی واکنش‌ها و معادلات حاکم، جمع‌بندی متدهای شبیه‌سازی، جدول کنترل ضخامت و پکیج کامل داده‌های استخراج‌شده مقالات.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              data-testid="download-literature-docx-btn"
              onClick={handleDownloadWord}
              disabled={isExportingDocx}
              className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium text-slate-800 bg-white hover:bg-slate-50 border border-slate-300 disabled:opacity-50 rounded-md transition-colors whitespace-nowrap shrink-0"
            >
              <FileText className="w-4 h-4 text-cyan-700" />
              {isExportingDocx
                ? 'در حال تولید فایل Word...'
                : 'مستند کامل فرآیند (Word .docx)'}
            </button>

            <button
              type="button"
              data-testid="download-complete-docs-package-zip-btn"
              onClick={handleDownloadCompletePackage}
              disabled={isExportingPkg}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 disabled:opacity-50 rounded-md transition-colors whitespace-nowrap shrink-0"
            >
              <FolderArchive className="w-4 h-4 text-cyan-400" />
              {isExportingPkg
                ? 'در حال بسته‌بندی پکیج کامل...'
                : 'دانلود پکیج ساختاریافته مستندات، معادلات و داده‌های مقالات (.zip)'}
            </button>
          </div>
        </div>

        {/* Clean Structured Package Contents Strip */}
        <div
          data-testid="structured-package-summary"
          className="grid grid-cols-1 md:grid-cols-3 gap-3 bg-slate-50 border border-slate-200 rounded-lg p-3.5 text-xs"
        >
          <div className="space-y-0.5">
            <div className="font-mono font-semibold text-cyan-800" dir="ltr">01_Process_Documentation/</div>
            <div className="text-slate-600">راهنمای جامع Word (.docx)، مراحل ۷گانه (Markdown)، معادلات XeLaTeX (.tex) و راهکارهای رفع معایب</div>
          </div>
          <div className="space-y-0.5">
            <div className="font-mono font-semibold text-cyan-800" dir="ltr">02_Extracted_Literature_Data/</div>
            <div className="text-slate-600">کاتالوگ کامل ۶ مقاله، نقاط دیجیتایزشده منحنی‌ها، پروفیل‌های شعاعی Preset، وزن‌ها و عوامل کنترل (CSV/JSON)</div>
          </div>
          <div className="space-y-0.5">
            <div className="font-mono font-semibold text-cyan-800" dir="ltr">03_PyTorch_Reference_PINN/</div>
            <div className="text-slate-600">کدهای ماژولار PyTorch آماده اجرا روی GPU همراه با روابط فیزیکی و وزن‌دهی تطبیقی (.py)</div>
          </div>
        </div>
      </div>

      {docxStatusFa && (
        <div
          data-testid="docx-export-status"
          className="bg-emerald-50 border border-emerald-200 text-emerald-900 rounded-md px-4 py-2.5 text-xs font-medium"
        >
          {docxStatusFa}
        </div>
      )}

      {/* Section 01: Complete Stage-by-Stage Process Walkthrough */}
      <section data-testid="process-walkthrough-section" className="space-y-4">
        <div>
          <h2 className="text-xl font-semibold text-slate-900">
            ۰۱. شرح کامل فرآیند از ابتدا تا انتها: مراحل، اثرات و واکنش‌های شیمیایی با معادلات حاکم
          </h2>
          <p className="text-sm text-slate-600 mt-1 max-w-4xl">
            در فرآیند اکسیداسیون انتخابی لیزری روی سیلیکون، {PROCESS_WALKTHROUGH_STAGES.length} پدیده کوپل‌شده به‌صورت متوالی و هم‌افزا از مقیاس پیکوثانیه تا اسکن پیوسته سطحی رخ می‌دهند.
          </p>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          {PROCESS_WALKTHROUGH_STAGES.map((stage) => (
            <article
              key={stage.stageNumber}
              className="bg-white border border-slate-200 rounded-lg p-5 flex flex-col justify-between space-y-3"
            >
              <div className="space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
                  <span className="font-semibold text-cyan-800">
                    گام {stage.stageNumber} از {PROCESS_WALKTHROUGH_STAGES.length}
                  </span>
                  <span className="font-mono" dir="ltr">{stage.timescale}</span>
                </div>
                <h3 className="text-base font-semibold text-slate-900">{stage.titleFa}</h3>
                <p className="text-xs text-slate-700 leading-relaxed">
                  {stage.phenomenaAndReactionsFa}
                </p>
                <div
                  dir="ltr"
                  className="bg-slate-50 border border-slate-200 rounded px-3 py-2 text-[11px] font-mono text-slate-800 overflow-x-auto space-y-1"
                >
                  {stage.equations.map((eq, i) => (
                    <div key={i}>{eq}</div>
                  ))}
                </div>
              </div>

              <div className="pt-2 border-t border-slate-100 text-xs text-cyan-900 leading-relaxed">
                <strong className="font-semibold">نقش در انتخاب‌پذیری:</strong> {stage.selectivityImpactFa}
              </div>
            </article>
          ))}
        </div>
      </section>

      {/* Section 02: Governing Equations Grounded in Reality */}
      <section>
        <div className="mb-4">
          <h2 className="text-xl font-semibold text-slate-900">
            ۰۲. معادلات حاکم واقعی و روابط ترموفیزیکی سیلیکون (بدون داده ساختگی)
          </h2>
          <p className="text-sm text-slate-600 mt-1 max-w-4xl">
            تمامی ضرایب، انرژی‌های فعال‌سازی و توابع اپتیکی-حرارتی در این شبیه‌ساز و کد PyTorch مستقیماً از جداول مرجع NIST و مقالات داوری‌شده استخراج شده‌اند.
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
          <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-2.5">
            <div className="text-xs text-slate-500">انتقال حرارت غیرخطی متقارن‌محوری · Glassbrenner &amp; Slack (1964) · NIST Shomate</div>
            <h3 className="text-base font-semibold text-slate-900">معادله بقای انرژی گذرا و منبع لیزری بیر-لامبرت</h3>
            <div dir="ltr" className="bg-slate-50 border border-slate-200 rounded px-3 py-2.5 text-xs font-mono text-slate-800 overflow-x-auto space-y-1">
              <div>ρ·Cp(T)·∂T/∂t = (1/r)∂/∂r(r·k(T)·∂T/∂r) + ∂/∂z(k(T)·∂T/∂z) + Q_laser(r, z, t)</div>
              <div>k_Si(T) = 150·(T / 300)^(-1.33) W/(m·K) · Cp_Si(T) via NIST-JANAF Shomate</div>
              <div>-k·∂T/∂z|_(z=0) = q_UV - h·(T - T_∞) - ε·σ_SB·(T⁴ - T_∞⁴)</div>
            </div>
            <p className="text-xs text-slate-600 leading-relaxed">
              برای طول موج ۳۵۵ نانومتر (فرابنفش، عمق نفوذ ~۹٫۳ nm) جذب به‌صورت شرط مرزی شار سطحی نیومن اعمال می‌شود و برای ۵۱۴/۵۳۲ نانومتر و ۱۰٫۶ میکرومتر از جذب حجمی وابسته به دما Jellison-Modine استفاده می‌گردد.
            </p>
          </div>

          <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-2.5">
            <div className="text-xs text-slate-500">سینتیک رشد SiO₂ · Deal-Grove (1965) · Massoud (1985) · Young-Tiller (1987)</div>
            <h3 className="text-base font-semibold text-slate-900">اکسیداسیون انتخابی خطی-سهموی، لایه نازک و اثر فوتونیکی</h3>
            <div dir="ltr" className="bg-slate-50 border border-slate-200 rounded px-3 py-2.5 text-xs font-mono text-slate-800 overflow-x-auto space-y-1">
              <div>dx_ox/dt = [ B(Ts)/(2x_ox + A(Ts)) + C₁·exp(-x_ox/L₁) + C₂·exp(-x_ox/L₂) ] · η_photo</div>
              <div>E_a,B = 1.23 eV · E_a,B/A = 2.00 eV · L₁ = 1.0 nm · L₂ = 7.0 nm</div>
              <div>η_photo = 1 + κ_opt(λ)·(Φ_photon / Φ_ref)  for hν &gt; E_g(Si)</div>
            </div>
            <p className="text-xs text-slate-600 leading-relaxed">
              وابستگی نمایی آرنیوسی ثابت‌ها به دمای سطحی موضعی T_s(r, t) سبب می‌شود رشد اکسید به‌طور خودکار به مرکز پرتو لیزر محدود شود و انتخاب‌پذیری فضایی شکل بگیرد.
            </p>
          </div>
        </div>
      </section>

      {/* Section 03: Comprehensive Synthesis of All Simulation Methods */}
      <section>
        <div className="mb-4">
          <h2 className="text-xl font-semibold text-slate-900">
            ۰۳. جمع‌بندی تمامی متدهای شبیه‌سازی اکسیداسیون انتخابی با لیزر در مقالات رسمی
          </h2>
          <p className="text-sm text-slate-600 mt-1 max-w-4xl">
            مقایسه روش‌شناختی شش خانواده اصلی مدل‌سازی از حل‌های تحلیلی و شبکه‌ای تا دینامیک مولکولی و شبکه‌های عصبی آگاه از فیزیک (PINN).
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-right border-collapse">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-700">
                  <th className="py-3 px-4">روش شبیه‌سازی</th>
                  <th className="py-3 px-4">مقالات و منابع شاخص</th>
                  <th className="py-3 px-4">فرمول‌بندی و سازوکار</th>
                  <th className="py-3 px-4">نقاط قوت</th>
                  <th className="py-3 px-4">محدودیت‌ها</th>
                  <th className="py-3 px-4">کاربرد در سیلیکون</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 text-xs text-slate-700">
                {SIMULATION_METHODS_SYNTHESIS.map((m) => (
                  <tr
                    key={m.id}
                    className={m.id === 'pinn' ? 'bg-cyan-50/50' : 'hover:bg-slate-50/70'}
                  >
                    <td className="py-3.5 px-4 align-top min-w-[170px]">
                      <div className="font-semibold text-slate-900">{m.methodNameFa}</div>
                      <div className="text-[11px] font-mono text-slate-500 mt-0.5" dir="ltr">
                        {m.methodNameEn}
                      </div>
                    </td>
                    <td className="py-3.5 px-4 align-top min-w-[160px] text-slate-600">
                      {m.keyPapers}
                    </td>
                    <td className="py-3.5 px-4 align-top min-w-[200px] leading-relaxed">
                      {m.governingFormFa}
                    </td>
                    <td className="py-3.5 px-4 align-top min-w-[180px] leading-relaxed">
                      {m.strengthsFa}
                    </td>
                    <td className="py-3.5 px-4 align-top min-w-[180px] leading-relaxed text-slate-600">
                      {m.limitationsFa}
                    </td>
                    <td className="py-3.5 px-4 align-top min-w-[150px] font-medium text-slate-900">
                      {m.siliconSuitability}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </section>

      {/* Section 04: Adaptive Loss Weighting Strategies */}
      <section>
        <div className="mb-4">
          <h2 className="text-xl font-semibold text-slate-900">
            ۰۴. استراتژی‌های حیاتی وزن‌دهی و کدنویسی PINN بر اساس مقالات مرجع
          </h2>
          <p className="text-sm text-slate-600 mt-1 max-w-4xl">
            در اکسیداسیون انتخابی با لیزر، گرادیان‌های فضایی-زمانی بسیار تند و کوپلینگ نمایی دما-اکسید باعث شکست PINN استاندارد با وزن ثابت می‌شود؛ چهار تکنیک زیر مستقیماً در کد PyTorch و موتور زنده پیاده‌سازی شده‌اند.
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
          {WEIGHTING_RECOMMENDATIONS.map((w) => (
            <div key={w.id} className="bg-white border border-slate-200 rounded-lg p-5 space-y-2">
              <div className="text-xs text-slate-500" dir="ltr">{w.paper}</div>
              <h3 className="text-base font-semibold text-slate-900">{w.methodFa}</h3>
              <div dir="ltr" className="bg-slate-50 border border-slate-200 rounded px-3 py-2 text-xs font-mono text-cyan-800">
                {w.equationLabel}
              </div>
              <p className="text-xs text-slate-600 leading-relaxed">
                {w.roleInSelectiveOxidationFa}
              </p>
            </div>
          ))}
        </div>
      </section>

      {/* Section 05: Controlling Oxide Thickness via Environmental & Process Parameters */}
      <section data-testid="controllability-section" className="space-y-4">
        <div className="bg-cyan-50/70 border border-cyan-200 rounded-lg p-5 space-y-2">
          <div className="flex items-center gap-2 text-base font-semibold text-slate-900">
            <SlidersHorizontal className="w-4 h-4 text-cyan-700 shrink-0" />
            <h2>
              ۰۵. آیا می‌توان با تغییر شرایط محیطی و پارامتری ضخامت اکسید را کنترل کرد؟
            </h2>
          </div>
          <p className="text-xs text-slate-700 leading-relaxed">
            <strong>بله — به‌طور دقیق و مهندسی‌شده در بازه ۱ نانومتر تا بیش از ۴۰ نانومتر قابل کنترل است.</strong>{' '}
            در معادله کامل سینتیک اکسیداسیون، ضخامت نهایی تابع هم‌زمان شرایط محیطی (فشار جزئی اکسیژن <span dir="ltr" className="font-mono">p_O₂</span>، نوع گاز محیط مانند هوای خشک، <span dir="ltr" className="font-mono">O₂</span> خالص یا بخار آب، و دمای پایه <span dir="ltr" className="font-mono">T_sub</span>) و پارامترهای لیزر (توان <span dir="ltr" className="font-mono">P</span>، شعاع کانونی <span dir="ltr" className="font-mono">w₀</span>، طول موج <span dir="ltr" className="font-mono">λ</span> و زمان مکث یا سرعت اسکن) است. تمامی این اهرم‌ها را می‌توانید به‌طور زنده در بخش «شبیه‌ساز PINN» آزمایش کنید.
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-right border-collapse">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-700">
                  <th className="py-3 px-4">اهرم کنترلی</th>
                  <th className="py-3 px-4">پارامتر و بازه عملی</th>
                  <th className="py-3 px-4">سازوکار فیزیکی حاکم</th>
                  <th className="py-3 px-4">تأثیر مستقیم بر ضخامت x_ox</th>
                  <th className="py-3 px-4">قید و نکته ایمنی</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 text-xs text-slate-700">
                {OXIDE_CONTROLLABILITY_FACTORS.map((f, idx) => (
                  <tr key={idx} className="hover:bg-slate-50/70">
                    <td className="py-3.5 px-4 align-top font-semibold text-slate-900 min-w-[160px]">
                      {f.parameterFa}
                    </td>
                    <td className="py-3.5 px-4 align-top min-w-[170px]">
                      <div className="font-mono text-cyan-800 font-semibold" dir="ltr">
                        {f.symbol}
                      </div>
                      <div className="text-[11px] text-slate-500 mt-0.5">{f.typicalRange}</div>
                    </td>
                    <td className="py-3.5 px-4 align-top min-w-[230px] leading-relaxed">
                      {f.mechanismFa}
                    </td>
                    <td className="py-3.5 px-4 align-top min-w-[190px] leading-relaxed font-medium text-slate-800">
                      {f.effectOnThicknessFa}
                    </td>
                    <td className="py-3.5 px-4 align-top min-w-[190px] leading-relaxed text-slate-600">
                      {f.constraintOrCaveatFa}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </section>

      {/* Section 06: Implemented Physics & PINN Remediations for Documented Drawbacks */}
      <section data-testid="remediations-literature-section" className="space-y-4">
        <div>
          <h2 className="text-xl font-semibold text-slate-900">
            ۰۶. راهکارها و ارتقاهای پیاده‌سازی‌شده برای رفع معایب روش (بدون داده‌سازی)
          </h2>
          <p className="text-sm text-slate-600 mt-1 max-w-4xl">
            بر اساس تحلیل علمی محدودیت‌های مدل پایه، چهار ارتقای مبتنی بر فیزیک واقعی مستقیماً به حل‌گر ADI، سینتیک سطحی و شبکه PINN افزوده شده و در فایل‌های Word، LaTeX و پکیج کامل ZIP ثبت گردیده‌اند.
          </p>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          {METHOD_REMEDIATIONS_UPGRADES.map((u, idx) => (
            <article
              key={idx}
              className="bg-white border border-slate-200 rounded-lg p-5 flex flex-col justify-between space-y-3"
            >
              <div className="space-y-2">
                <div className="text-xs font-medium text-amber-800">
                  عیب برطرف‌شده: {u.targetDrawbackFa}
                </div>
                <h3 className="text-base font-semibold text-slate-900">{u.remediationTitleFa}</h3>
                <p className="text-xs text-slate-700 leading-relaxed">{u.implementedPhysicsFa}</p>
                <div
                  dir="ltr"
                  className="bg-slate-50 border border-slate-200 rounded px-3 py-2 text-[11px] font-mono text-cyan-800 overflow-x-auto"
                >
                  {u.equationOrCodeAnchor}
                </div>
              </div>
              <div className="pt-2 border-t border-slate-100 text-xs text-slate-600 leading-relaxed">
                <strong className="text-slate-800">مرز اعتبار باقیمانده:</strong> {u.remainingBoundaryFa}
              </div>
            </article>
          ))}
        </div>
      </section>
    </div>
  );
};
