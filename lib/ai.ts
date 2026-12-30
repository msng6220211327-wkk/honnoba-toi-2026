import OpenAI from 'openai';
import { zodTextFormat } from 'openai/helpers/zod';
import type * as z from 'zod';
import type { Task } from './tasks.ts';
import { AppError } from './types.ts';

const MODEL = process.env.OPENAI_MODEL || 'gpt-6.1-terra';
let client: OpenAI | undefined;

/** 決めた形のJSONで返してもらう。会話の内容はログに出さない */
export async function ask<S extends z.ZodType>(task: Task<S>): Promise<z.infer<S>> {
  if (!process.env.OPENAI_API_KEY) throw new AppError('CONFIG');
  client ??= new OpenAI({ timeout: 90_000 });
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const res = await client.responses.create({
        model: MODEL,
        instructions: task.system,
        input: task.user,
        reasoning: { effort: task.effort },
        max_output_tokens: 16000,
        text: { format: zodTextFormat(task.schema, 'result') },
        // 応答をOpenAIの管理画面に残さない(不正利用の監視ログは別に最大30日残る)
        store: false,
      });
      const parts = res.output.flatMap((o) => (o.type === 'message' ? o.content : []));
      if (parts.some((p) => p.type === 'refusal') || res.incomplete_details?.reason === 'content_filter') throw new AppError('REFUSED');
      if (res.status !== 'completed') continue; // 途中で切れた
      const text = parts.map((p) => (p.type === 'output_text' ? p.text : '')).join('');
      const parsed = task.schema.safeParse(JSON.parse(text));
      if (parsed.success) return parsed.data;
    } catch (e) {
      if (e instanceof AppError) throw e;
      if (e instanceof SyntaxError) continue;
      if (!(e instanceof OpenAI.APIError)) {
        console.error('[ai] 想定外のエラー', (e as Error)?.name);
        throw new AppError('AI');
      }
      console.error('[ai]', e.status, e.code, e.requestID);
      // キーの誤り、残高不足、使えないモデル名は、待っても直らない
      if ([401, 403, 404].includes(e.status ?? 0) || e.code === 'insufficient_quota') throw new AppError('CONFIG');
      if (e.status === 429) throw new AppError('RATE');
      throw new AppError('AI');
    }
  }
  throw new AppError('AI');
}
