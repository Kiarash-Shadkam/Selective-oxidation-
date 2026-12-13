import fs from 'node:fs';
import path from 'node:path';
import {
  NOVEL_MANUSCRIPT_REGIMES,
  NovelSuiteBundle,
  computeNovelAblationStudy,
  runSingleNovelRegime,
} from '../src/physics/novelRegimeRunner';
import {
  buildNovelCaseStudyDocxBuffer,
  buildNovelSuiteTextFiles,
} from '../src/utils/novelRegimeZipExporter';

async function main() {
  const outRoot = path.resolve(process.cwd(), 'results', 'three_main_regimes');
  fs.mkdirSync(outRoot, { recursive: true });

  console.log('Running physics PDE/ADI, 3D moving-scan, and Kirchhoff-PINN for regimes N1, N2, N3 + 5-stage ablation...');
  const results = NOVEL_MANUSCRIPT_REGIMES.map((def) => runSingleNovelRegime(def));
  const ablation = computeNovelAblationStudy(results[0]);
  const suite: NovelSuiteBundle = { results, ablation };
  const textFiles = buildNovelSuiteTextFiles(suite);

  let count = 0;
  for (const [relPath, content] of Object.entries(textFiles)) {
    const dest = path.join(outRoot, relPath);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, content, 'utf8');
    count += 1;
  }

  const docxBytes = await buildNovelCaseStudyDocxBuffer(suite);
  const docxPath = path.join(outRoot, '00_Manuscript_Overview_and_LaTeX', 'Novel_Case_Study_Report.docx');
  fs.mkdirSync(path.dirname(docxPath), { recursive: true });
  fs.writeFileSync(docxPath, docxBytes);
  count += 1;

  console.log(`Exported ${count} files to ${outRoot}`);
  for (const res of suite.results) {
    console.log(
      ` - ${res.definition.shortCode}: T_max=${Math.max(res.peakPdeTempK, res.scanSolution.peakTempK).toFixed(1)} K ` +
        `(melt margin +${res.meltMarginK.toFixed(0)} K), PDE=${res.peakPdeOxideNm.toFixed(2)} nm, ` +
        `PINN=${res.peakPinnOxideNm.toFixed(2)} nm (L2=${res.finalL2TempPct.toFixed(2)}%), ` +
        `ScanMean=${res.scanSolution.trackMeanOxideNm.toFixed(2)} nm (${res.scanSolution.trackUniformityPct.toFixed(1)}% unif)`
    );
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
