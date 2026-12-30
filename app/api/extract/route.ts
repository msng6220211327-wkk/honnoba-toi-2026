import * as z from 'zod';
import { ask } from '@/lib/claude';
import { handle } from '@/lib/guard';
import { extractTask } from '@/lib/tasks';

export const maxDuration = 120;
export const POST = handle(z.object({ text: z.string().min(80).max(12_000) }), ({ text }) => ask(extractTask(text)));
