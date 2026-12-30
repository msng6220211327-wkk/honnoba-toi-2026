import * as z from 'zod';
import { ask } from '@/lib/claude';
import { dialogueInput, handle } from '@/lib/guard';
import { nextTask } from '@/lib/tasks';

export const maxDuration = 120;
export const POST = handle(z.object({ dialogue: dialogueInput }), ({ dialogue }) => ask(nextTask(dialogue)));
