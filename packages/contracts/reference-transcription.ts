import { z } from 'zod';
import { referenceTextSchema } from './synthesis.ts';

const id = z.uuid();
export const referenceJobSchema = z.discriminatedUnion('state', [
  z.object({ id, state: z.literal('waiting') }),
  z.object({ id, state: z.literal('running') }),
  z.object({ id, state: z.literal('completed'), text: referenceTextSchema }),
  z.object({ id, state: z.literal('failed'), error: z.string() }),
]);
export type ReferenceJob = z.infer<typeof referenceJobSchema>;
