import Anthropic from '@anthropic-ai/sdk';
import { betaZodOutputFormat } from '@anthropic-ai/sdk/helpers/beta/zod';
import type * as z from 'zod';
import type { Task } from './tasks.ts';
import { AppError } from './types.ts';

const MODEL = process.env.ANTHROPIC_MODEL || 'claude-opus-5-6';
let client: Anthropic | undefined;

/** 決めた形のJSONで返してもらう。会話の内容はログに出さない */
export async function ask<S extends z.ZodType>(task: Task<S>): Promise<z.infer<S>> {
  if (!process.env.ANTHROPIC_API_KEY) throw new AppError('CONFIG');
  client ??= new Anthropic({ timeout: 90_000 });
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const res = await client.beta.messages.create({
        model: MODEL,
        max_tokens: 16000,
        system: task.system,
        messages: [{ role: 'user', content: task.user }],
        output_config: { effort: task.effort, format: betaZodOutputFormat(task.schema) },
        // 安全フィルタの誤検知で止まったとき、別モデルで自動的にやり直す
        betas: ['server-side-fallback-2026-07-01'],
        fallbacks: 'default',
      });
      if (res.stop_reason === 'refusal') throw new AppError('REFUSED');
      if (res.stop_reason !== 'end_turn') continue; // 形が崩れた・途中で切れた
      const text = res.content.findLast((b) => b.type === 'text')?.text ?? '';
      const parsed = task.schema.safeParse(JSON.parse(text));
      if (parsed.success) return parsed.data;
    } catch (e) {
      if (e instanceof AppError) throw e;
      if (e instanceof SyntaxError) continue;
      if (e instanceof Anthropic.AuthenticationError || e instanceof Anthropic.PermissionDeniedError) {
        console.error('[ai] 認証エラー', e.status);
        throw new AppError('CONFIG');
      }
      if (e instanceof Anthropic.RateLimitError) throw new AppError('RATE');
      if (e instanceof Anthropic.APIError) console.error('[ai]', e.status, e.type, e.requestID);
      else console.error('[ai] 想定外のエラー', (e as Error)?.name);
      throw new AppError('AI');
    }
  }
  throw new AppError('AI');
}
