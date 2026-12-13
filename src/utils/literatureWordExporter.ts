import {
  AlignmentType,
  BorderStyle,
  Document,
  HeadingLevel,
  Packer,
  Paragraph,
  ShadingType,
  Table,
  TableCell,
  TableRow,
  TextRun,
  WidthType,
} from 'docx';
import {
  SILICON_VALIDATION_PAPERS,
  SIMULATION_METHODS_SYNTHESIS,
  WEIGHTING_RECOMMENDATIONS,
} from '../data/literatureData';
import {
  OXIDE_CONTROLLABILITY_FACTORS,
  PROCESS_WALKTHROUGH_STAGES,
} from '../data/processWalkthroughData';
import {
  METHOD_LIMITATIONS_DRAWBACKS,
  METHOD_REMEDIATIONS_UPGRADES,
} from './validationReportExporter';

function rtlPara(text: string, opts?: { bold?: boolean; size?: number; color?: string; spaceAfter?: number; spaceBefore?: number }): Paragraph {
  return new Paragraph({
    bidirectional: true,
    alignment: AlignmentType.RIGHT,
    spacing: {
      after: opts?.spaceAfter ?? 120,
      before: opts?.spaceBefore ?? 0,
      line: 320,
    },
    children: [
      new TextRun({
        text,
        bold: opts?.bold ?? false,
        size: opts?.size ?? 22, // 11pt
        color: opts?.color ?? '1E293B',
        font: 'Tahoma',
        rightToLeft: true,
      }),
    ],
  });
}

function rtlHeading(text: string, level: typeof HeadingLevel.HEADING_1 | typeof HeadingLevel.HEADING_2 | typeof HeadingLevel.HEADING_3): Paragraph {
  const size =
    level === HeadingLevel.HEADING_1 ? 32 : level === HeadingLevel.HEADING_2 ? 26 : 23;
  return new Paragraph({
    heading: level,
    bidirectional: true,
    alignment: AlignmentType.RIGHT,
    spacing: { before: 240, after: 120 },
    children: [
      new TextRun({
        text,
        bold: true,
        size,
        color: '0F172A',
        font: 'Tahoma',
        rightToLeft: true,
      }),
    ],
  });
}

function ltrEquationPara(eq: string): Paragraph {
  return new Paragraph({
    bidirectional: false,
    alignment: AlignmentType.LEFT,
    spacing: { before: 40, after: 40 },
    shading: { type: ShadingType.CLEAR, fill: 'F1F5F9' },
    border: {
      top: { style: BorderStyle.SINGLE, size: 4, color: 'CBD5E1' },
      bottom: { style: BorderStyle.SINGLE, size: 4, color: 'CBD5E1' },
      left: { style: BorderStyle.SINGLE, size: 4, color: 'CBD5E1' },
      right: { style: BorderStyle.SINGLE, size: 4, color: 'CBD5E1' },
    },
    children: [
      new TextRun({
        text: `  ${eq}  `,
        font: 'Consolas',
        size: 19,
        color: '0E7490',
        rightToLeft: false,
      }),
    ],
  });
}

function makeCell(text: string, opts?: { header?: boolean; ltr?: boolean; widthPct?: number }): TableCell {
  return new TableCell({
    width: opts?.widthPct ? { size: opts.widthPct, type: WidthType.PERCENTAGE } : undefined,
    shading: opts?.header ? { type: ShadingType.CLEAR, fill: 'E2E8F0' } : undefined,
    margins: { top: 80, bottom: 80, left: 100, right: 100 },
    children: [
      new Paragraph({
        bidirectional: !(opts?.ltr ?? false),
        alignment: opts?.ltr ? AlignmentType.LEFT : AlignmentType.RIGHT,
        children: [
          new TextRun({
            text,
            bold: opts?.header ?? false,
            size: 19,
            color: opts?.header ? '0F172A' : '334155',
            font: opts?.ltr ? 'Consolas' : 'Tahoma',
            rightToLeft: !(opts?.ltr ?? false),
          }),
        ],
      }),
    ],
  });
}

export async function buildLiteratureProcessDocxBlob(): Promise<Blob> {
  const doc = new Document({
    sections: [
      {
        properties: {},
        children: [
          rtlHeading(
            'مستند جامع فیزیک فرآیند، واکنش‌ها، معادلات حاکم و اسکن لیزر اکسیداسیون انتخابی سیلیکون (SiOx-PINN)',
            HeadingLevel.HEADING_1
          ),
          rtlPara(
            'این گزارش علمی بر اساس مقالات داوری‌شده و ثوابت فیزیکی مرجع (NIST-JANAF، Glassbrenner-Slack، Jellison-Modine، Deal-Grove، Massoud، Boyd-Wilson، Boyd-Micheli، Young-Tiller و Dasgupta et al.) تدوین شده و کل زنجیره فیزیکی ۷ مرحله‌ای از لحظه تابش پرتو و تشکیل نوار اکسید در اسکن لیزر متحرک (۲بعدی x–z و ۳بعدی x–y–z) تا وزن‌دهی PINN و سازوکارهای کنترل ضخامت را پوشش می‌دهد.',
            { color: '475569', spaceAfter: 200 }
          ),

          // Section 1: 7-Stage End-to-End Physical Process
          rtlHeading(
            'بخش ۱: شرح گام‌به‌گام ۷ مرحله‌ای فرآیند از لحظه تابش تا اسکن سطحی و تثبیت لایه SiO₂',
            HeadingLevel.HEADING_2
          ),
          ...PROCESS_WALKTHROUGH_STAGES.flatMap((stage) => [
            rtlHeading(`مرحله ${stage.stageNumber}: ${stage.titleFa} [${stage.timescale}]`, HeadingLevel.HEADING_3),
            rtlPara(stage.phenomenaAndReactionsFa, { spaceAfter: 80 }),
            ...stage.equations.map((eq) => ltrEquationPara(eq)),
            rtlPara(`نقش در انتخاب‌پذیری فضایی: ${stage.selectivityImpactFa}`, {
              bold: true,
              color: '0E7490',
              spaceBefore: 60,
              spaceAfter: 160,
            }),
          ]),

          // Question answer callout on Oxidation Delay
          rtlHeading(
            'پاسخ تحلیلی: آیا اکسید در همان لحظه تابش تولید می‌شود یا با گذشت زمان؟',
            HeadingLevel.HEADING_3
          ),
          rtlPara(
            'خیر — تشکیل اکسید با یک دوره تأخیر و کمون گرمایی (Thermal Incubation Lag) رخ می‌دهد. در لحظه t = 0 جذب فوتون‌ها و تولید جفت الکترون-حفره فوری است، اما تا زمانی که دمای سطح به آستانه فعال‌سازی آرنیوس (~950 تا 1050 کلوین) نرسد، نرخ شکست پیوند Si–Si ناچیز بوده و ضخامت روی مقدار بومی اولیه (x_native) باقی می‌ماند. پس از عبور از زمان آستانه t_onset، ابتدا رشد سریع لایه نازک (Massoud + تقویت فوتونیکی) رخ داده و سپس با ضخیم‌شدن SiO₂ فرآیند به رژیم نفوذمحدود سهموی Deal-Grove وارد می‌شود.',
            { spaceAfter: 200 }
          ),

          // Section 2: Controllability of Oxide Thickness
          rtlHeading(
            'بخش ۲: آیا می‌توان با تغییر شرایط محیطی و پارامتری ضخامت اکسید را کنترل کرد؟',
            HeadingLevel.HEADING_2
          ),
          rtlPara(
            'بله؛ ضخامت نهایی لایه اکسید (x_ox) و عرض ناحیه اکسیدشده به‌طور کامل از طریق کنترل هم‌زمان شرایط محیطی (فشار جزئی اکسیژن p_O₂ یا تغییر اتمسفر به بخار آب/هوا و دمای پیش‌گرمایش بستر T_sub) و پارامترهای لیزر و فرآیند (توان P، شعاع پرتو w₀، طول موج λ، زمان مکث یا سرعت اسکن v_scan و جهت کریستالی ویفر) قابل تنظیم از ۱ نانومتر تا ده‌ها نانومتر است.',
            { spaceAfter: 120 }
          ),
          new Table({
            width: { size: 100, type: WidthType.PERCENTAGE },
            rows: [
              new TableRow({
                children: [
                  makeCell('اهرم کنترلی', { header: true, widthPct: 16 }),
                  makeCell('پارامتر و بازه', { header: true, widthPct: 16 }),
                  makeCell('سازوکار فیزیکی', { header: true, widthPct: 28 }),
                  makeCell('اثر بر ضخامت اکسید', { header: true, widthPct: 22 }),
                  makeCell('قید و محدودیت', { header: true, widthPct: 18 }),
                ],
              }),
              ...OXIDE_CONTROLLABILITY_FACTORS.map(
                (f) =>
                  new TableRow({
                    children: [
                      makeCell(f.parameterFa),
                      makeCell(`${f.symbol} (${f.typicalRange})`, { ltr: true }),
                      makeCell(f.mechanismFa),
                      makeCell(f.effectOnThicknessFa),
                      makeCell(f.constraintOrCaveatFa),
                    ],
                  })
              ),
            ],
          }),

          // Section 3: Simulation Methods Synthesis
          rtlHeading(
            'بخش ۳: جمع‌بندی متدهای شبیه‌سازی اکسیداسیون انتخابی در مقالات رسمی',
            HeadingLevel.HEADING_2
          ),
          new Table({
            width: { size: 100, type: WidthType.PERCENTAGE },
            rows: [
              new TableRow({
                children: [
                  makeCell('روش شبیه‌سازی', { header: true, widthPct: 16 }),
                  makeCell('مراجع شاخص', { header: true, widthPct: 16 }),
                  makeCell('فرمول‌بندی حاکم', { header: true, widthPct: 24 }),
                  makeCell('نقاط قوت', { header: true, widthPct: 22 }),
                  makeCell('محدودیت‌ها', { header: true, widthPct: 22 }),
                ],
              }),
              ...SIMULATION_METHODS_SYNTHESIS.map(
                (m) =>
                  new TableRow({
                    children: [
                      makeCell(`${m.methodNameFa} (${m.methodNameEn})`),
                      makeCell(m.keyPapers, { ltr: true }),
                      makeCell(m.governingFormFa),
                      makeCell(m.strengthsFa),
                      makeCell(m.limitationsFa),
                    ],
                  })
              ),
            ],
          }),

          // Section 4: Adaptive Loss Weighting Strategies in PINN
          rtlHeading(
            'بخش ۴: تکنیک‌های وزن‌دهی و کدنویسی حیاتی PINN برای اکسیداسیون انتخابی',
            HeadingLevel.HEADING_2
          ),
          ...WEIGHTING_RECOMMENDATIONS.flatMap((w) => [
            rtlHeading(w.methodFa, HeadingLevel.HEADING_3),
            rtlPara(`مرجع: ${w.paper}`, { color: '475569', spaceAfter: 40 }),
            ltrEquationPara(w.equationLabel),
            rtlPara(w.roleInSelectiveOxidationFa, { spaceBefore: 40, spaceAfter: 140 }),
          ]),

          // Section 5: Validation Benchmark Papers Summary
          rtlHeading(
            'بخش ۵: مشخصات ۶ مقاله معتبر سیلیکون برای اعتبارسنجی مدل',
            HeadingLevel.HEADING_2
          ),
          new Table({
            width: { size: 100, type: WidthType.PERCENTAGE },
            rows: [
              new TableRow({
                children: [
                  makeCell('مقاله و سال', { header: true, widthPct: 22 }),
                  makeCell('منبع لیزر / کوره', { header: true, widthPct: 20 }),
                  makeCell('شرایط دقیق آزمایشگاهی', { header: true, widthPct: 26 }),
                  makeCell('ضخامت مرجع (nm)', { header: true, widthPct: 12 }),
                  makeCell('دستاورد کلیدی', { header: true, widthPct: 20 }),
                ],
              }),
              ...SILICON_VALIDATION_PAPERS.map(
                (p) =>
                  new TableRow({
                    children: [
                      makeCell(`${p.authors} (${p.year}) — ${p.journal}`, { ltr: true }),
                      makeCell(p.laserOrSource),
                      makeCell(p.reportedCondition, { ltr: true }),
                      makeCell(`${p.reportedOxideNm.toFixed(1)} nm`, { ltr: true }),
                      makeCell(p.keyFindingsFa),
                    ],
                  })
              ),
            ],
          }),

          // Section 6: Method Drawbacks & Implemented Physics/Numerical Remediations
          rtlHeading(
            'بخش ۶: معایب روش، راهکارهای علمی رفع آن‌ها و ارتقاهای پیاده‌سازی‌شده در حل‌گر (بدون داده‌سازی)',
            HeadingLevel.HEADING_2
          ),
          rtlPara(
            'تمامی ارتقاهای زیر بر پایه روابط معتبر فیزیکی-شیمیایی و بدون هیچ‌گونه داده مصنوعی یا برازش موردی روی کدهای حل‌گر ADI و PINN اعمال شده‌اند:',
            { color: '475569', spaceAfter: 120 }
          ),
          ...METHOD_REMEDIATIONS_UPGRADES.flatMap((u, idx) => [
            rtlHeading(`۶-${idx + 1}. ${u.remediationTitleFa}`, HeadingLevel.HEADING_3),
            rtlPara(`عیب هدف: ${u.targetDrawbackFa}`, { bold: true, color: '92400E', spaceAfter: 40 }),
            rtlPara(u.implementedPhysicsFa, { spaceAfter: 60 }),
            ltrEquationPara(u.equationOrCodeAnchor),
            rtlPara(`مرز اعتبار باقیمانده: ${u.remainingBoundaryFa}`, {
              color: '475569',
              spaceBefore: 40,
              spaceAfter: 140,
            }),
          ]),
          rtlHeading('خلاصه محدودیت‌های بنیادی باقیمانده', HeadingLevel.HEADING_3),
          ...METHOD_LIMITATIONS_DRAWBACKS.map((d) =>
            rtlPara(`• ${d.titleFa}: ${d.detailFa}`, { spaceAfter: 80 })
          ),
        ],
      },
    ],
  });

  return Packer.toBlob(doc);
}

export async function exportLiteratureProcessWordDocx(
  fileName = 'SiOx-PINN_Complete_Process_and_Equations_Guide.docx'
): Promise<void> {
  const blob = await buildLiteratureProcessDocxBlob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}
