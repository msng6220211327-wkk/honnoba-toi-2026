import * as z from 'zod';
import { ask } from '@/lib/claude';
import { dialogueInput, handle } from '@/lib/guard';
import { echoTask } from '@/lib/tasks';

export const maxDuration = 120;
const body = z.object({
  dialogue: dialogueInput,
  previous: z.string().max(1500).optional(),
  feedback: z.string().max(400).optional(),
});
export const POST = handle(body, (b) => ask(echoTask(b.dialogue, b.previous, b.feedback)));
