import { z } from 'zod';
import { landerManifestDigestSchema } from './lander-connection';

export const landerItemRefSchema = z.object({
  job: z.string().uuid(),
  ordinal: z.number().int().nonnegative(),
  generation: z.string().uuid(),
});

export const landerWorkAuthoritySchema = landerItemRefSchema
  .extend({ authority: landerManifestDigestSchema })
  .strict();
