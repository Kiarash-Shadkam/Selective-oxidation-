import 'dotenv/config';
import express from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { GoogleGenAI, Type } from '@google/genai';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const IS_PROD = process.env.NODE_ENV === 'production';

function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY is missing in server environment.');
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

const AUDIT_RESPONSE_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    overallVerdict: {
      type: Type.STRING,
      description: 'One of APPROVED_PHYSICALLY_CONSISTENT, CAUTION_SENSITIVITY_GAP, or REJECTED_OUT_OF_RANGE',
    },
    authenticityScore: {
      type: Type.INTEGER,
      description: 'Physical integrity & anti-fabrication score from 0 to 100 based strictly on real physics consistency.',
    },
    antiFabricationSummaryFa: {
      type: Type.STRING,
      description: 'Persian evaluation confirming whether real physical constants/sensitivities are preserved without data fabrication or cherry-picking.',
    },
    criticalSensitivities: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          titleFa: { type: Type.STRING },
          status: { type: Type.STRING, description: 'PASS, WARN, or FAIL' },
          paperReference: { type: Type.STRING },
          scientificFindingFa: { type: Type.STRING },
        },
        required: ['titleFa', 'status', 'paperReference', 'scientificFindingFa'],
      },
    },
    modelGapsAndRealityNotesFa: {
      type: Type.STRING,
      description: 'Honest scientific explanation in Persian of real-world discrepancies vs ideal lab reports (poly-Si grain diffusion, stationary vs scanned beam, optical skin depth, CO2 free-carrier bifurcation).',
    },
    recommendedControlsFa: {
      type: Type.ARRAY,
      items: { type: Type.STRING },
    },
    directAnswerFa: {
      type: Type.STRING,
      description: 'Concise Persian answer to the user audit question if provided, or overall executive scientific takeaway.',
    },
  },
  required: [
    'overallVerdict',
    'authenticityScore',
    'antiFabricationSummaryFa',
    'criticalSensitivities',
    'modelGapsAndRealityNotesFa',
    'recommendedControlsFa',
    'directAnswerFa',
  ],
};

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '2mb' }));

  app.post('/api/validation-audit', async (req, res) => {
    try {
      const { dossier, userQuestionFa } = req.body ?? {};
      if (!dossier || typeof dossier !== 'object') {
        res.status(400).json({ error: 'Missing physics validation dossier payload.' });
        return;
      }

      const ai = getGeminiClient();

      const systemInstruction = `You are a strict, peer-review-grade Silicon Laser Oxidation & Physics-Informed Neural Network (PINN) Scientific Auditor.
Your primary mandate:
1. Prevent fabricated data, ad-hoc curve fitting, per-benchmark tuning, or artificial masking (such as clamping at 1687 K silicon melting point to hide thermal blowup).
2. Value physical fidelity, sensitivity consistency, energy/time-step convergence, and honest reporting of discrepancies FAR MORE than artificially low benchmark error percentages.
3. Evaluate ALL critical physics sensitivities established in published silicon oxidation papers:
   - Deal & Grove (1965): exponential Arrhenius sensitivity (Ea_B = 1.23 eV, Ea_B/A = 2.00 eV) so small ΔT changes cause nonlinear oxide changes.
   - Massoud, Plummer & Irene (1985): thin-oxide (<30 nm) enhancement terms with characteristic lengths L1=1 nm, L2=7 nm.
   - Boyd & Micheli (1987) & Young & Tiller (1987): separation of thermal heating vs above-bandgap (hν > 1.12 eV) photonic carrier enhancement; zero photonic boost at 10.6 µm CO2.
   - Boyd & Wilson (1982): CO2 10.6 µm free-carrier absorption nonlinearity requiring wafer preheat (≥ ~673 K) and prone to thermal runaway bifurcation.
   - Dasgupta, Ok & Rohatgi (2023): 355 nm UV sub-10 nm surface skin absorption, sub-ms dwell/scan regime, and poly-Si vs c-Si grain-boundary diffusivity differences.
   - PINN & Numerical Rigor: Wang et al. (2021, 2024) Causal temporal weighting + LRA gradient balancing vs uniform failure, McClenny (2023) self-adaptive masking, and Backward-Euler/RK2 time-step (dt vs dt/2) independence.
4. Respond strictly in the requested JSON schema with clear, technical Persian prose (keep scientific citations, equations, and units in standard Latin notation). Keep strings concise and insightful.`;

      const promptText = `Inspect the following live computed physics dossier from the SiOx-PINN simulator and 6 silicon validation benchmarks. Check for any signs of synthetic tuning, melting-cap masking, dt discretization sensitivity, or missing physics caveats.

${userQuestionFa ? `Specific Researcher Audit Question:\n${String(userQuestionFa)}\n\n` : ''}Computed Dossier JSON:
${JSON.stringify(dossier, null, 2)}`;

      const candidateModels = ['gemini-4-hydrogen', 'gemini-3.5-flash-lite'] as const;
      let usedModel: string = candidateModels[0];
      let rawText = '';
      let lastErr: unknown = null;

      for (const modelName of candidateModels) {
        for (let attempt = 0; attempt < 2; attempt++) {
          try {
            const response = await ai.models.generateContent({
              model: modelName,
              contents: promptText,
              config: {
                systemInstruction,
                responseMimeType: 'application/json',
                responseSchema: AUDIT_RESPONSE_SCHEMA,
              },
            });
            rawText = (response.text ?? '').trim();
            if (rawText) {
              usedModel = modelName;
              break;
            }
          } catch (modelErr: unknown) {
            lastErr = modelErr;
            const msg = modelErr instanceof Error ? modelErr.message : String(modelErr);
            if ((msg.includes('503') || msg.includes('UNAVAILABLE')) && attempt === 0) {
              await new Promise((r) => setTimeout(r, 900));
              continue;
            }
            if (msg.includes('503') || msg.includes('UNAVAILABLE') || msg.includes('429')) {
              break;
            }
            throw modelErr;
          }
        }
        if (rawText) break;
      }

      if (!rawText) {
        if (lastErr) throw lastErr;
        res.status(502).json({ error: 'پاسخ خالی از مدل هوش مصنوعی ممیز دریافت شد.' });
        return;
      }

      const parsed = JSON.parse(rawText);
      res.json({ audit: parsed, model: usedModel });
    } catch (err: unknown) {
      const rawMessage = err instanceof Error ? err.message : 'Unexpected validation auditor error';
      console.error('[validation-audit] error:', rawMessage);
      const isBusy = rawMessage.includes('503') || rawMessage.includes('UNAVAILABLE');
      const isQuota = rawMessage.includes('429') || rawMessage.includes('RESOURCE_EXHAUSTED');
      const friendlyError = isBusy
        ? 'سرویس Gemini موقتاً شلوغ است (503 Service Unavailable). لطفاً چند ثانیه بعد مجدداً امتحان کنید.'
        : isQuota
        ? 'سهمیه موقت فراخوانی Gemini به پایان رسیده است (429 Quota Exceeded). لطفاً دقایقی بعد تلاش کنید.'
        : rawMessage;
      res.status(isBusy ? 503 : isQuota ? 429 : 500).json({ error: friendlyError });
    }
  });

  if (!IS_PROD) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('/{*splat}', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`SiOx-PINN server listening on http://0.0.0.0:${PORT} (${IS_PROD ? 'production' : 'development'})`);
  });
}

startServer();
