import { ApiError, FinishReason, GoogleGenAI, ThinkingLevel } from '@google/genai';
import type { GenerateContentResponse } from '@google/genai';
import * as z from 'zod';
import type { Task } from './tasks.ts';
import { AppError } from './types.ts';

/** 無料枠の回数制限はモデルごとに数えられるので、上限に達したら次のモデルを使う */
const MODELS = (process.env.GEMINI_MODELS || 'gemini-3.8-flash,gemini-3.5-flash-lite,gemini-3.1-flash-lite').split(',').map((m) => m.trim()).filter(Boolean);
const EFFORT = { minimal: ThinkingLevel.MINIMAL, low: ThinkingLevel.LOW, medium: ThinkingLevel.MEDIUM };
const BLOCKED: (FinishReason | undefined)[] = [FinishReason.SAFETY, FinishReason.PROHIBITED_CONTENT, FinishReason.BLOCKLIST, FinishReason.SPII];
/** 無料枠では、返事をしないまま固まることがある。この時間を過ぎたら次のモデルにも同時に聞き、早いほうを使う */
const HEDGE = Number(process.env.GEMINI_HEDGE_MS ?? 5000);
/** 全モデルが混雑していたら、少し待ってもう一巡する。ここを過ぎたらあきらめる */
const WAIT = Number(process.env.GEMINI_WAIT_MS ?? 2000);
const DEADLINE = 60_000;
let client: GoogleGenAI | undefined;

/** fatal: ほかのモデルでも同じ結果になる。dead: 待っても変わらないので、二巡目では使わない */
class Failure extends Error {
  error: AppError;
  kind: 'fatal' | 'dead' | 'again';
  constructor(error: AppError, kind: 'fatal' | 'dead' | 'again') {
    super(error.code);
    this.error = error;
    this.kind = kind;
  }
}

/**
 * 決めた形のJSONで返してもらう。会話の内容はログに出さない。
 * onText を渡すと、書きかけの全文をそのつど受け取れる。
 */
export async function ask<S extends z.ZodType>(task: Task<S>, onText?: (text: string) => void): Promise<z.infer<S>> {
  if (!process.env.GEMINI_API_KEY) throw new AppError('CONFIG', 'no key');
  // 短い読み取りは、速い軽量モデルから聞く
  const queue = task.effort === 'minimal' ? [...MODELS.slice(1), MODELS[0]] : [...MODELS];
  const again: string[] = [];
  const errors: AppError[] = [];
  const start = Date.now();
  const stop = new AbortController();
  let leader = ''; // 書きかけを見せるのは、最初に書きはじめたモデルのものだけ
  let running = 0;
  let round = 1;
  let timer: ReturnType<typeof setTimeout> | undefined;

  return new Promise<z.infer<S>>((resolve, reject) => {
    const finish = (end: () => void) => {
      if (stop.signal.aborted) return;
      clearTimeout(timer);
      stop.abort();
      end();
    };
    const next = () => {
      if (stop.signal.aborted) return;
      clearTimeout(timer);
      const model = queue.shift();
      if (!model) {
        if (running) return;
        if (round === 1 && again.length && Date.now() - start < DEADLINE) {
          round = 2;
          queue.push(...again);
          timer = setTimeout(next, WAIT);
          return;
        }
        // 混雑が1つでもあれば、時間をおけば直る見込みがある
        return finish(() => reject(errors.find((e) => e.code === 'RATE') ?? errors.find((e) => e.code === 'AI') ?? errors[0]));
      }
      running++;
      const show = onText && ((text: string) => {
        if (stop.signal.aborted || !text) return;
        leader ||= model;
        if (leader === model) onText(text);
      });
      once(model, task, stop.signal, show).then(
        (v) => finish(() => resolve(v)),
        (e: Failure) => {
          running--;
          if (stop.signal.aborted) return;
          if (leader === model) leader = '';
          console.error('[ai]', model, e.error.code, e.error.detail);
          if (e.kind === 'fatal') return finish(() => reject(e.error));
          if (e.kind === 'again') again.push(model);
          errors.push(e.error);
          next();
        },
      );
      timer = setTimeout(next, process.env.GEMINI_HEDGE_MS ? HEDGE : (task.patience ?? HEDGE));
    };
    next();
  });
}

/** 1つのモデルに聞く。形がくずれたときだけ、その場でもう一度聞く。失敗は必ず Failure で投げる */
async function once<S extends z.ZodType>(model: string, task: Task<S>, abortSignal: AbortSignal, onText?: (text: string) => void): Promise<z.infer<S>> {
  client ??= new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY, httpOptions: { timeout: 40_000 } });
  const { $schema: _, ...schema } = z.toJSONSchema(task.schema);
  let thinking = true;
  let detail = '';
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const request = {
        model,
        contents: task.user,
        config: {
          abortSignal,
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
      if (blocked || BLOCKED.includes(reason)) throw new Failure(new AppError('REFUSED', 'blocked'), 'fatal');
      detail = `finish ${reason ?? 'none'}`;
      if (reason !== FinishReason.STOP) continue; // 途中で切れた
      detail = 'format';
      const parsed = task.schema.safeParse(JSON.parse(text));
      if (parsed.success) return parsed.data;
    } catch (e) {
      if (e instanceof Failure) throw e;
      if (e instanceof SyntaxError) continue;
      // 時間切れや、通信が途中で切れたとき
      if (!(e instanceof ApiError)) throw new Failure(new AppError('RATE', (e as Error)?.name ?? 'unknown'), 'again');
      detail = `status ${e.status}`;
      if ([401, 403].includes(e.status) || (e.status === 400 && /api.?key/i.test(e.message))) throw new Failure(new AppError('CONFIG', detail), 'fatal');
      // 考える深さの指定を受けつけないモデルなら、指定なしでやり直す
      if (e.status === 400 && thinking) {
        thinking = false;
        continue;
      }
      if (e.status >= 500) throw new Failure(new AppError('RATE', detail), 'again');
      throw new Failure(new AppError(e.status === 429 ? 'RATE' : e.status === 404 ? 'CONFIG' : 'AI', detail), 'dead');
    }
  }
  throw new Failure(new AppError('AI', detail), 'again');
}
