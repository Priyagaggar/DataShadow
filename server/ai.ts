// Analysis provider. Claude when credentials are configured, otherwise clearly labelled fixed rules.
import Anthropic from '@anthropic-ai/sdk';
import { rulesAdvice, type Advice, type InsightPacket } from '../src/finance/insight.ts';

export interface AnalystInfo { engine: 'claude' | 'rules'; model: string | null; label: string }
export interface Analyst { info: AnalystInfo; analyze(p: InsightPacket): Promise<Advice & { source: AnalystInfo }> }

class AnalystError extends Error { name = 'AnalystError'; }

const RULES_INFO: AnalystInfo = { engine: 'rules', model: null, label: 'Rules-based demonstration. No AI model was used.' };

const SYSTEM = `You are a careful personal finance advisor. You receive a privacy-minimised summary of one person's monthly spending in INR: rounded category averages, never individual transactions. Categories named "custom-N" are private user categories; refer to them only by that name.
Give at most 5 practical, non-judgmental recommendations that address the requested task. Each recommendation's ref must be one of the item refs supplied, or "overall". monthlySaving must be between 0 and that item's monthlyAverage. Do not invent data that was not supplied, and do not give medical advice.`;

const SCHEMA = {
  type: 'object', additionalProperties: false, required: ['summary', 'recommendations'],
  properties: {
    summary: { type: 'string' },
    recommendations: {
      type: 'array',
      items: {
        type: 'object', additionalProperties: false, required: ['ref', 'title', 'detail', 'monthlySaving', 'priority'],
        properties: {
          ref: { type: 'string' }, title: { type: 'string' }, detail: { type: 'string' },
          monthlySaving: { type: 'number' }, priority: { type: 'string', enum: ['high', 'medium', 'low'] },
        },
      },
    },
  },
};

export function createAnalyst(env = process.env): Analyst {
  const provider = env.AI_PROVIDER ?? (env.ANTHROPIC_API_KEY ? 'anthropic' : 'rules');
  if (provider !== 'anthropic') {
    return { info: RULES_INFO, analyze: async p => ({ ...rulesAdvice(p), source: RULES_INFO }) };
  }
  const model = env.AI_MODEL || 'claude-opus-5-5';
  const info: AnalystInfo = { engine: 'claude', model, label: `Claude (${model}) on the server` };
  const client = new Anthropic({ timeout: 60_000, maxRetries: 1 });
  return {
    info,
    async analyze(packet) {
      const response = await client.beta.messages.create({
        model,
        max_tokens: 8000,
        betas: ['server-side-fallback-2026-07-01'],
        fallbacks: 'default',
        system: SYSTEM,
        output_config: { effort: 'medium', format: { type: 'json_schema', schema: SCHEMA } },
        messages: [{ role: 'user', content: JSON.stringify(packet) }],
      });
      if (response.stop_reason === 'refusal') throw new AnalystError('The AI model declined this request.');
      if (response.stop_reason === 'max_tokens') throw new AnalystError('The AI response was cut off. Try again.');
      const text = response.content.flatMap(b => (b.type === 'text' ? [b.text] : [])).join('');
      // response.model names the model that actually answered (it differs if a fallback ran).
      return { ...(JSON.parse(text) as Advice), source: { ...info, model: response.model, label: `Claude (${response.model}) on the server` } };
    },
  };
}
