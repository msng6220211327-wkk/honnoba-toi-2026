import { ApiError, FinishReason, GoogleGenAI, ThinkingLevel } from '@google/genai';
import type { GenerateContentResponse } from '@google/genai';
import * as z from 'zod';
import type { Task } from './tasks.ts';
import { AppError } from './types.ts';

/** 無料枠の回数制限はモデルごとに数えられるので、上限に達したら次のモデルを使う */
const MODELS = (process.env.GEMINI_MODELS || 'gemini-3.8-flash,gemini-3.5-flash-lite,gemini-3.1-flash-lite').split(',').map((m) => m.trim()).filter(Boolean);
const EFFORT = { minimal: ThinkingLevel.MINIMAL, low: ThinkingLevel.LOW, medium: ThinkingLevel.MEDIUM };
const BLOCKED: (FinishReason | undefined)[] = [FinishReason.SAFETY, FinishReason.PROHIBITED_CONTENT, FinishReason.BLOCKLIST, FinishReason.SPII];
/** 全モデルが混雑していたら、少し待ってもう一巡する。ここを過ぎたらあきらめる */
const WAIT = Number(process.env.GEMINI_WAIT_MS ?? 2000);
const DEADLINE = 85_000;
let client: GoogleGenAI | undefined;

/**
 * 決めた形のJSONで返してもらう。会話の内容はログに出さない。
 * onText を渡すと、書きかけの全文をそのつど受け取れる。
 */
export async function ask<S extends z.ZodType>(task: Task<S>, onText?: (text: string) => void): Promise<z.infer<S>> {
  if (!process.env.GEMINI_API_KEY) throw new AppError('CONFIG');
  client ??= new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY, httpOptions: { timeout: 40_000 } });
  const { $schema: _, ...schema } = z.toJSONSchema(task.schema);
  let last: 'RATE' | 'CONFIG' | 'AI' = 'AI';
  let detail = '';
  const start = Date.now();
  const dead = new Set<string>();
  for (const [i, model] of [...MODELS, ...MODELS].entries()) {
    if (dead.has(model)) continue;
    if (i >= MODELS.length && !dead.has('waited')) {
      dead.add('waited');
      await new Promise((r) => setTimeout(r, WAIT));
    }
    if (Date.now() - start > DEADLINE) break;
    let thinking = true;
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const request = {
          model,
          contents: task.user,
          config: {
            systemInstruction: task.system,
            responseMimeType: 'application/json',
            responseJsonSchema: schema,
            maxOutputTokens: 16000,
            ...(thinking ? { thinkingConfig: { thinkingLevel: EFFORT[task.effort] } } : {}),
          },
        };
        let text = '';
        let reason: FinishReason | undefined;
        let blocked = false;
        const take = (r: GenerateContentResponse) => {
          text += r.text ?? '';
          reason = r.candidates?.[0]?.finishReason ?? reason;
          blocked ||= !!r.promptFeedback?.blockReason;
        };
        if (onText)
          for await (const part of await client.models.generateContentStream(request)) {
            take(part);
            onText(text);
          }
        else take(await client.models.generateContent(request));
        if (blocked || BLOCKED.includes(reason)) throw new AppError('REFUSED');
        detail = `finish ${reason ?? 'none'}`;
        if (reason !== FinishReason.STOP) continue; // 途中で切れた
        detail = 'format';
        const parsed = task.schema.safeParse(JSON.parse(text));
        if (parsed.success) return parsed.data;
      } catch (e) {
        if (e instanceof AppError) throw e;
        if (e instanceof SyntaxError) continue;
        if (!(e instanceof ApiError)) {
          console.error('[ai] 想定外のエラー', model, (e as Error)?.name);
          // 通信が途中で切れたときなど。次のモデルで試す
          last = 'AI';
          detail = (e as Error)?.name ?? 'unknown';
          break;
        }
        detail = `status ${e.status}`;
        console.error('[ai]', model, e.status);
        if ([401, 403].includes(e.status) || (e.status === 400 && /api.?key/i.test(e.message))) throw new AppError('CONFIG', detail);
        // 考える深さの指定を受けつけないモデルなら、指定なしでやり直す
        if (e.status === 400 && thinking) {
          thinking = false;
          continue;
        }
        // 上限(429)と使えないモデル名(404)は、待っても変わらないので外す。混雑(5xx)は二巡目でまた試す
        if (e.status < 500) dead.add(model);
        last = e.status === 429 || e.status >= 500 ? 'RATE' : e.status === 404 ? 'CONFIG' : 'AI';
        break;
      }
    }
  }
  throw new AppError(last, detail);
}
