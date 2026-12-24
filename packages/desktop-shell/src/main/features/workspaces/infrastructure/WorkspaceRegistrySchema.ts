import { WORKSPACE_COLORS } from '@bento/core-domain';
import { z } from 'zod';

export const projectSnapshotSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  path: z.string().min(1),
  createdAt: z.string().min(1),
  mainBranches: z.array(z.string().min(1)).readonly().default([]),
  sharedPaths: z.array(z.string().min(1)).readonly().default([]),
  repositorySettings: z
    .record(
      z.object({
        enabled: z.boolean().default(true),
        mainBranches: z.array(z.string().min(1)).readonly().default([])
      })
    )
    .default({})
});

/** Lembrete (R79): campo estranho vira o padrão; item que não dá para ler sai sozinho, sem levar os outros. */
const reminderItemSchema = z.object({
  id: z.string().min(1),
  title: z.string(),
  text: z.string().optional().catch(undefined),
  done: z.boolean().catch(false),
  createdAt: z.string().catch(''),
  origin: z
    .union([z.object({ kind: z.literal('person') }), z.object({ kind: z.literal('claude'), tabName: z.string() })])
    .catch({ kind: 'person' as const })
}).transform(({ text, ...rest }) => (text ? { ...rest, text } : rest));

/** Tag antiga (texto) ou item: o registro de antes continua sendo lido. */
const remindersSchema = z
  .array(z.union([z.string(), reminderItemSchema]).nullable().catch(null))
  .transform((list) => list.filter((item) => item !== null))
  .readonly()
  .optional()
  .catch(undefined);

export const workspaceSnapshotSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  projects: z.array(projectSnapshotSchema).readonly(),
  createdAt: z.string().min(1),
  // Cor desconhecida (versão futura do Bento) vira "sem cor" em vez de quebrar o registro.
  color: z.enum(WORKSPACE_COLORS).optional().catch(undefined),
  reminders: remindersSchema
});

export const workspaceRegistryFileSchema = z.object({
  version: z.literal(1),
  workspaces: z.array(workspaceSnapshotSchema).readonly()
});

export type WorkspaceRegistryFile = z.infer<typeof workspaceRegistryFileSchema>;
