import 'dotenv/config';
import { GoogleGenAI } from '@google/genai';
import express from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import { parseDDMMYYYYToISO } from './src/domain/dates.ts';
import {
  buildFixPrompt,
  buildSamplePlanJson,
  parseAndValidatePlanText,
  parseAndValidateQuestionsJson,
  validatePlanPromptInput,
  type GeminiPlanGenerationPayload,
  type PlanPromptInput,
} from './src/domain/plan.ts';

const MODEL_ID = 'gemini-3.5-flash-lite';
const PORT = Number(process.env.PORT) || 3000;
const __dirname = path.dirname(fileURLToPath(import.meta.url));

const QUESTIONS_RESPONSE_SCHEMA = {
  type: 'object',
  properties: {
    questions: {
      type: 'array',
      minItems: 4,
      maxItems: 6,
      items: {
        type: 'object',
        properties: {
          id: { type: 'string' },
          question: {
            type: 'string',
            description: 'Short, specific clarifying question to build a realistic schedule.',
          },
          placeholder: {
            type: 'string',
            description: 'Short concrete example hint for the user reply box.',
          },
        },
        required: ['id', 'question', 'placeholder'],
      },
    },
  },
  required: ['questions'],
};

const PLAN_RESPONSE_SCHEMA = {
  type: 'object',
  properties: {
    version: { type: 'integer' },
    goal: { type: 'string' },
    note: { type: 'string' },
    milestones: {
      type: 'array',
      minItems: 1,
      maxItems: 6,
      items: {
        type: 'object',
        properties: {
          title: { type: 'string' },
          tasks: {
            type: 'array',
            minItems: 1,
            items: {
              type: 'object',
              properties: {
                title: { type: 'string' },
                type: { type: 'string', enum: ['once', 'daily', 'weekly'] },
                minutes: { type: 'integer' },
                start: {
                  type: 'string',
                  description: 'Start/scheduled date strictly formatted as DD/MM/YYYY.',
                },
                end: {
                  type: 'string',
                  description: 'End date strictly formatted as DD/MM/YYYY; must equal start when type is once.',
                },
                timesPerWeek: {
                  type: 'integer',
                  description: 'Integer 1 to 6 ONLY when type is weekly; omit completely for once or daily.',
                },
              },
              required: ['title', 'type', 'minutes', 'start', 'end'],
            },
          },
        },
        required: ['title', 'tasks'],
      },
    },
  },
  required: ['version', 'goal', 'note', 'milestones'],
};

function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    throw new Error('MISSING_GEMINI_API_KEY');
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });
}

function parseGoalToPromptInput(goalObj: unknown): { ok: true; input: PlanPromptInput } | { ok: false; error: string } {
  if (!goalObj || typeof goalObj !== 'object') {
    return { ok: false, error: 'Missing goal details.' };
  }
  const g = goalObj as Record<string, unknown>;
  const outcome = typeof g.outcome === 'string' ? g.outcome : '';
  const todayIso = typeof g.today === 'string' ? (parseDDMMYYYYToISO(g.today) ?? '') : '';
  const deadlineIso = typeof g.deadline === 'string' ? (parseDDMMYYYYToISO(g.deadline) ?? '') : '';
  const dailyMinutes = Number(g.dailyMinutes);
  const description = typeof g.description === 'string' ? g.description : '';

  const input: PlanPromptInput = {
    outcome,
    today: todayIso,
    deadline: deadlineIso,
    dailyMinutes,
    description,
  };
  const err = validatePlanPromptInput(input);
  if (err) return { ok: false, error: err };
  return { ok: true, input };
}

function formatGeminiError(err: unknown): { status: number; error: string } {
  const raw = err instanceof Error ? err.message : String(err ?? 'Unknown error');
  if (raw === 'MISSING_GEMINI_API_KEY') {
    return {
      status: 503,
      error: 'Gemini API key is not configured. Check Settings > Secrets or use Manual JSON.',
    };
  }
  if (raw.includes('PERMISSION_DENIED') || raw.includes('API_KEY_INVALID') || raw.includes('403')) {
    return {
      status: 502,
      error: 'Gemini API key is invalid or lacks permission. Check Settings > Secrets.',
    };
  }
  if (raw.includes('RESOURCE_EXHAUSTED') || raw.includes('429')) {
    return {
      status: 429,
      error: 'Gemini rate or quota limit reached. Try again shortly.',
    };
  }
  return {
    status: 502,
    error: `Gemini request failed: ${raw}`,
  };
}

const app = express();
app.use(express.json({ limit: '1mb' }));

app.post('/api/plan/questions', async (req, res) => {
  try {
    const body = req.body as Record<string, unknown>;
    const goalCheck = parseGoalToPromptInput(body?.goal);
    if (!goalCheck.ok) {
      res.status(400).json({ error: goalCheck.error });
      return;
    }

    const ai = getGeminiClient();
    const isReplan = body?.mode === 'replan' && Boolean(body?.replanContext);

    const systemInstruction = [
      'You are a practical productivity planner.',
      'Given structured JSON describing a user goal (and optional replanning progress/tasks), ask 4 to 6 concise, high-signal clarifying questions to help build a realistic daily/weekly schedule.',
      isReplan
        ? 'Focus questions on what caused missed days or blockers, which current tasks to keep/drop/adjust, and realistic capacity from today onward.'
        : 'Focus questions on current skill/starting point, specific weekly day constraints or busy days, preferred session lengths, and sub-topic priorities.',
      'Return valid JSON matching the requested schema with at least 4 distinct questions in the "questions" array.',
    ].join('\n');

    const inputJson = JSON.stringify(body, null, 2);

    const firstTurn = await ai.interactions.create({
      model: MODEL_ID,
      input: inputJson,
      system_instruction: systemInstruction,
      store: false,
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: QUESTIONS_RESPONSE_SCHEMA,
      },
    });

    let parsed = parseAndValidateQuestionsJson(firstTurn.output_text ?? '', 4);

    if (!parsed.ok) {
      const retryTurn = await ai.interactions.create({
        model: MODEL_ID,
        input: `${inputJson}\n\nPrevious response error: ${parsed.error}. Provide at least 4 clear questions in the JSON "questions" array.`,
        system_instruction: systemInstruction,
        store: false,
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: QUESTIONS_RESPONSE_SCHEMA,
        },
      });
      parsed = parseAndValidateQuestionsJson(retryTurn.output_text ?? '', 4);
    }

    if (!parsed.ok) {
      res.status(422).json({ error: parsed.error });
      return;
    }

    res.json({ questions: parsed.questions });
  } catch (err) {
    const formatted = formatGeminiError(err);
    res.status(formatted.status).json({ error: formatted.error });
  }
});

app.post('/api/plan/generate', async (req, res) => {
  try {
    const payload = req.body as GeminiPlanGenerationPayload;
    const goalCheck = parseGoalToPromptInput(payload?.goal);
    if (!goalCheck.ok) {
      res.status(400).json({ error: goalCheck.error });
      return;
    }

    const ai = getGeminiClient();
    const isReplan = payload?.mode === 'replan' && Boolean(payload?.replanContext);
    const sampleJson = buildSamplePlanJson(goalCheck.input.today, goalCheck.input.deadline);

    const systemInstruction = [
      'You are a realistic planner generating an actionable schedule JSON.',
      'The user input is a structured JSON payload containing goal details, clarifying question/answer pairs, and additionalDetails (plus replanContext when replanning).',
      isReplan
        ? 'This is a REPLAN: use replanContext and user answers to build the updated remaining schedule from goal.today onward. Do not re-schedule completed one-off tasks.'
        : 'Build a realistic milestone-by-milestone schedule starting on or after goal.today up to goal.deadline.',
      'Strict rules:',
      '- Return ONLY one valid JSON object matching the schema with "version": 1, non-empty "goal", string "note", and 1 to 6 "milestones".',
      '- Every milestone must have a non-empty "title" and 1+ "tasks".',
      '- Every task must start with a verb, have "type" in ("once", "daily", "weekly"), integer "minutes" 1..600.',
      '- ALL dates ("start" and "end") MUST be strictly DD/MM/YYYY between goal.today and goal.deadline (never YYYY-MM-DD or MM/DD/YYYY).',
      '- For "once" tasks, "end" MUST strictly equal "start".',
      '- For "weekly" tasks, "timesPerWeek" MUST be an integer 1..6. Completely OMIT "timesPerWeek" for "once" and "daily" tasks.',
      '- Respect daily budget: keep tasks due on any single day within goal.dailyMinutes and at most 5 tasks per day, leaving slack for missed days.',
      `Reference sample format:\n${sampleJson}`,
    ].join('\n');

    const inputJson = JSON.stringify(payload, null, 2);

    const turn = await ai.interactions.create({
      model: MODEL_ID,
      input: inputJson,
      system_instruction: systemInstruction,
      store: false,
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: PLAN_RESPONSE_SCHEMA,
      },
    });

    const rawText = turn.output_text ?? '';
    let validated = parseAndValidatePlanText(rawText);

    if (!validated.ok) {
      const fixInput = buildFixPrompt(rawText, validated.errors, goalCheck.input);
      const repairTurn = await ai.interactions.create({
        model: MODEL_ID,
        input: fixInput,
        system_instruction: systemInstruction,
        store: false,
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: PLAN_RESPONSE_SCHEMA,
        },
      });
      validated = parseAndValidatePlanText(repairTurn.output_text ?? '');
    }

    if (!validated.ok) {
      res.status(422).json({
        error: validated.errors[0] ?? 'Generated plan JSON failed validation.',
        errors: validated.errors,
      });
      return;
    }

    res.json({ draft: validated.draft });
  } catch (err) {
    const formatted = formatGeminiError(err);
    res.status(formatted.status).json({ error: formatted.error });
  }
});

const isProd = process.env.NODE_ENV === 'production';

if (!isProd) {
  const { createServer: createViteServer } = await import('vite');
  const vite = await createViteServer({
    server: { middlewareMode: true },
    appType: 'spa',
  });
  app.use(vite.middlewares);
} else {
  const distDir = path.resolve(__dirname, 'dist');
  app.use(express.static(distDir));
  app.use((_req, res) => {
    res.sendFile(path.join(distDir, 'index.html'));
  });
}

app.listen(PORT, '0.0.0.0', () => {
  console.log(`Server listening on http://localhost:${PORT}`);
});
