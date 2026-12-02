import type { Language, WorkItem } from '@solo-sprints/shared';
import { DEFAULT_GEMINI_MODEL } from '../config.js';

export interface GeminiCandidateInput {
  id: string;
  title: string;
  effectiveMinutes: number;
  complexity: string | null;
  dueDate: string | null;
  backlogOrder: number;
  projectName: string | null;
  milestoneTitle: string | null;
}

export interface GeminiPlanningRequest {
  apiKey: string;
  model: string;
  language: Language;
  sprintName: string;
  sprintGoal: string;
  remainingAvailableMinutes: number;
  candidates: GeminiCandidateInput[];
  fetchFn?: typeof fetch;
}

export interface GeminiPlanningResponse {
  summary: string;
  selected: Array<{
    workItemId: string;
    rationale: string;
  }>;
}

export interface GeminiRefinementSuggestion {
  acceptanceCriteria: string;
  suggestedSize: 'XS' | 'S' | 'M' | 'L' | 'XL';
  suggestedComplexity: 'easy' | 'moderate' | 'challenging' | 'hard' | 'genius';
  nextStepHint: string;
  suggestedSubtasks?: string[];
}

export interface GeminiModelInfo {
  id: string;
  displayName: string;
}

export function normalizeGeminiModel(model: string): string {
  const cleaned = model.trim().replace(/^models\//i, '').trim();
  return cleaned || DEFAULT_GEMINI_MODEL;
}

export function extractGeminiErrorMessage(status: number, rawBody: string): string {
  try {
    const parsed = JSON.parse(rawBody) as { error?: { message?: unknown } };
    if (typeof parsed?.error?.message === 'string' && parsed.error.message.trim()) {
      return `HTTP ${status}: ${parsed.error.message.trim()}`;
    }
  } catch {
    // Non-JSON response body handled below
  }
  const compact = rawBody.replace(/\s+/g, ' ').trim();
  return compact ? `HTTP ${status}: ${compact.slice(0, 400)}` : `HTTP ${status}`;
}

function parseGeminiVersionScore(id: string): number {
  const m = /^gemini-(\d+)(?:\.(\d+))?/i.exec(id);
  if (!m) return 0;
  const major = Number.parseInt(m[1] || '0', 10);
  const minor = Number.parseInt(m[2] || '0', 10);
  return major * 100 + minor;
}

function rankGeminiVariant(id: string): number {
  const lower = id.toLowerCase();
  const isUnstable = /-(exp|preview)\b|latest/.test(lower);
  const baseRank =
    lower.includes('flash') && !lower.includes('lite')
      ? 0
      : lower.includes('flash-lite')
        ? 1
        : lower.includes('pro')
          ? 2
          : 3;
  return isUnstable ? baseRank + 10 : baseRank;
}

export async function listGeminiModels(
  apiKey: string,
  fetchFn: typeof fetch = fetch
): Promise<{ ok: boolean; models: GeminiModelInfo[]; message?: string }> {
  const key = apiKey.trim();
  if (!key) {
    return { ok: false, models: [], message: 'No Gemini API key configured.' };
  }

  const url = `https://generativelanguage.googleapis.com/v1beta/models?pageSize=100&key=${encodeURIComponent(
    key
  )}`;
  const res = await fetchFn(url, { method: 'GET' });
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    return { ok: false, models: [], message: extractGeminiErrorMessage(res.status, body) };
  }

  const data = (await res.json()) as {
    models?: Array<{
      name?: string;
      displayName?: string;
      supportedGenerationMethods?: string[];
    }>;
  };

  const byId = new Map<string, GeminiModelInfo>();
  for (const m of data.models || []) {
    if (!Array.isArray(m.supportedGenerationMethods)) continue;
    if (!m.supportedGenerationMethods.includes('generateContent')) continue;
    const rawId = typeof m.name === 'string' ? m.name.trim().replace(/^models\//i, '').trim() : '';
    if (!rawId || !/^gemini-/i.test(rawId)) continue;
    if (/-(embedding|tts|image|audio)\b|embedding/i.test(rawId)) continue;
    if (!byId.has(rawId)) {
      byId.set(rawId, {
        id: rawId,
        displayName:
          typeof m.displayName === 'string' && m.displayName.trim() ? m.displayName.trim() : rawId,
      });
    }
  }

  const models = Array.from(byId.values()).sort((a, b) => {
    const verDiff = parseGeminiVersionScore(b.id) - parseGeminiVersionScore(a.id);
    if (verDiff !== 0) return verDiff;
    const varDiff = rankGeminiVariant(a.id) - rankGeminiVariant(b.id);
    if (varDiff !== 0) return varDiff;
    return a.id.localeCompare(b.id);
  });

  return { ok: true, models };
}

export async function callGeminiPlanning(
  req: GeminiPlanningRequest
): Promise<GeminiPlanningResponse> {
  const fetchFn = req.fetchFn ?? fetch;
  const model = normalizeGeminiModel(req.model);
  const langLabel = req.language === 'de' ? 'German' : 'English';

  const systemInstruction = [
    `You are a pragmatic Solo-Scrum sprint planner replying ONLY with valid JSON.`,
    `Write summary and rationale strings in ${langLabel}.`,
    `Select candidate IDs ONLY from the provided candidates list.`,
    `Do NOT exceed remainingAvailableMinutes (${req.remainingAvailableMinutes} min).`,
    `Prioritize backlogOrder, approaching due dates, and alignment with the sprint goal.`,
    `Output JSON schema: { "summary": string, "selected": [{ "workItemId": string, "rationale": string }] }`,
  ].join(' ');

  const userPayload = {
    sprintName: req.sprintName,
    sprintGoal: req.sprintGoal,
    remainingAvailableMinutes: req.remainingAvailableMinutes,
    candidates: req.candidates,
  };

  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
    model
  )}:generateContent?key=${encodeURIComponent(req.apiKey)}`;

  const response = await fetchFn(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: systemInstruction }] },
      contents: [{ role: 'user', parts: [{ text: JSON.stringify(userPayload) }] }],
      generationConfig: {
        temperature: 0.2,
        responseMimeType: 'application/json',
      },
    }),
  });

  if (!response.ok) {
    const errText = await response.text().catch(() => '');
    throw new Error(`Gemini API ${extractGeminiErrorMessage(response.status, errText)}`);
  }

  const data = (await response.json()) as {
    candidates?: Array<{
      content?: { parts?: Array<{ text?: string }> };
    }>;
  };
  const rawText = data.candidates?.[0]?.content?.parts?.[0]?.text;
  if (!rawText) {
    throw new Error('Gemini API returned an empty response.');
  }

  const parsed = JSON.parse(rawText) as Partial<GeminiPlanningResponse>;
  if (!Array.isArray(parsed.selected)) {
    throw new Error('Gemini JSON response missing "selected" array.');
  }

  return {
    summary: typeof parsed.summary === 'string' ? parsed.summary : '',
    selected: parsed.selected
      .filter(
        (item): item is { workItemId: string; rationale: string } =>
          Boolean(item) && typeof item.workItemId === 'string'
      )
      .map((item) => ({
        workItemId: item.workItemId,
        rationale: typeof item.rationale === 'string' ? item.rationale : '',
      })),
  };
}

export async function testGeminiConnection(
  apiKey: string,
  model: string,
  fetchFn: typeof fetch = fetch
): Promise<{ ok: boolean; message: string }> {
  if (!apiKey.trim()) {
    return { ok: false, message: 'No Gemini API key configured.' };
  }
  const normalizedModel = normalizeGeminiModel(model);
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
    normalizedModel
  )}:generateContent?key=${encodeURIComponent(apiKey.trim())}`;
  const res = await fetchFn(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      contents: [{ role: 'user', parts: [{ text: 'Reply with OK' }] }],
      generationConfig: { maxOutputTokens: 8 },
    }),
  });
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    return { ok: false, message: extractGeminiErrorMessage(res.status, body) };
  }
  return { ok: true, message: `Connected to ${normalizedModel}` };
}

export async function suggestTaskRefinement(
  params: {
    apiKey: string;
    model: string;
    item: WorkItem;
    language: Language;
    fetchFn?: typeof fetch;
  }
): Promise<GeminiRefinementSuggestion> {
  const fetchFn = params.fetchFn ?? fetch;
  const model = normalizeGeminiModel(params.model);
  const langLabel = params.language === 'de' ? 'German' : 'English';
  const prompt = [
    `Refine this personal Scrum task in ${langLabel}.`,
    `Return strict JSON: { "acceptanceCriteria": string, "suggestedSize": "XS"|"S"|"M"|"L"|"XL", "suggestedComplexity": "easy"|"moderate"|"challenging"|"hard"|"genius", "nextStepHint": string, "suggestedSubtasks": string[] }`,
    `If the task is broad or should be split, include 2-5 concrete subtask titles in suggestedSubtasks; otherwise an empty array.`,
    `Task: ${JSON.stringify({
      title: params.item.title,
      description: params.item.description,
      acceptanceCriteria: params.item.acceptanceCriteria,
      externalDependency: params.item.externalDependency,
    })}`,
  ].join('\n');

  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
    model
  )}:generateContent?key=${encodeURIComponent(params.apiKey)}`;
  const res = await fetchFn(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      contents: [{ role: 'user', parts: [{ text: prompt }] }],
      generationConfig: { temperature: 0.3, responseMimeType: 'application/json' },
    }),
  });

  if (!res.ok) {
    const txt = await res.text().catch(() => '');
    throw new Error(`Gemini API ${extractGeminiErrorMessage(res.status, txt)}`);
  }
  const data = (await res.json()) as {
    candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
  };
  const raw = data.candidates?.[0]?.content?.parts?.[0]?.text || '{}';
  const parsed = JSON.parse(raw) as Partial<GeminiRefinementSuggestion>;
  const validSizes = ['XS', 'S', 'M', 'L', 'XL'] as const;
  const validComp = ['easy', 'moderate', 'challenging', 'hard', 'genius'] as const;

  return {
    acceptanceCriteria:
      typeof parsed.acceptanceCriteria === 'string' ? parsed.acceptanceCriteria : '',
    suggestedSize: validSizes.includes(parsed.suggestedSize as (typeof validSizes)[number])
      ? (parsed.suggestedSize as (typeof validSizes)[number])
      : 'M',
    suggestedComplexity: validComp.includes(
      parsed.suggestedComplexity as (typeof validComp)[number]
    )
      ? (parsed.suggestedComplexity as (typeof validComp)[number])
      : 'moderate',
    nextStepHint: typeof parsed.nextStepHint === 'string' ? parsed.nextStepHint : '',
    suggestedSubtasks: Array.isArray(parsed.suggestedSubtasks)
      ? parsed.suggestedSubtasks.filter((s): s is string => typeof s === 'string' && s.trim().length > 0)
      : [],
  };
}
