import { promises as fs } from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { type McpTool, type ToolContext } from '../ToolTypes';
import { drawFlow, gifFromVideo, stepSchema } from './RecordingTools';
import { asJson } from './ToolHelpers';
import { emptyVideoMessage, inspectRecording } from './videoChecks';

/** Pasta onde o bento-browser grava vídeos e prints da aba (R45). */
const RECORDINGS_DIR = '.bento/gravacoes';
const VIDEO_EXTENSIONS = new Set(['.webm', '.mp4']);

const finishSchema = z
  .object({
    title: z.string().min(1).max(120),
    video: z.string().min(1).max(4096).optional(),
    size: z.object({ width: z.number().int().min(16).max(7680), height: z.number().int().min(16).max(4320) }).strict().optional(),
    steps: z.array(z.union([z.string().min(1).max(80), stepSchema])).max(24).optional()
  })
  .strict();

/** Vídeo mais novo da pasta de gravações da aba; null se não houver. */
export async function newestVideo(workspaceDirectory: string): Promise<string | null> {
  const dir = path.join(workspaceDirectory, RECORDINGS_DIR);
  const names = (await fs.readdir(dir).catch(() => [])).filter((name) => VIDEO_EXTENSIONS.has(path.extname(name).toLowerCase()));
  const dated = await Promise.all(names.map(async (name) => ({ name, mtime: (await fs.stat(path.join(dir, name))).mtimeMs })));
  const [newest] = dated.sort((a, b) => b.mtime - a.mtime);
  return newest ? `${RECORDINGS_DIR}/${newest.name}` : null;
}

/** Passo dado só como texto vira `{ id, label }` na ordem. */
function toSteps(steps: NonNullable<z.infer<typeof finishSchema>['steps']>) {
  return steps.map((step, index) => (typeof step === 'string' ? { id: `p${index + 1}`, label: step } : step));
}

/** Vídeo pedido (ou o mais novo), já conferido: vazio vira erro claro, não GIF. */
async function checkedVideo(input: z.infer<typeof finishSchema>, context: ToolContext) {
  const video = input.video ?? (await newestVideo(context.workspaceDirectory));
  if (!video) {
    throw new Error('Nenhum vídeo em .bento/gravacoes; pare a gravação com browser_stop_video antes.');
  }
  const check = await inspectRecording(context, video, input.size);
  if (check?.empty) {
    throw new Error(emptyVideoMessage(video, check.facts));
  }
  return { video, warnings: check?.warnings ?? [] };
}

async function finishRecording(args: unknown, context: ToolContext): Promise<string> {
  const input = finishSchema.parse(args);
  const { video, warnings } = await checkedVideo(input, context);
  const gif = await gifFromVideo({ video }, context);
  const steps = input.steps && input.steps.length > 0 ? toSteps(input.steps) : null;
  const board = steps ? await drawFlow({ title: input.title, steps }, context) : null;
  return asJson({ video, ...gif, ...(warnings.length > 0 ? { warnings } : {}), ...(board ? { board: board.board, elements: board.elements } : {}) });
}

export const RECORDING_MACRO_TOOLS: ReadonlyArray<McpTool> = [
  {
    name: 'finish_recording',
    description:
      'Fecha uma gravação numa chamada só, depois de browser_stop_video: pega o vídeo mais novo de .bento/gravacoes ' +
      '(ou video), gera o GIF ao lado e, se vierem steps, desenha o fluxo no Quadro do workspace. steps pode ser só ' +
      'texto ("Login", "Painel") ou { id, label, image } com o print de cada tela. Antes do GIF confere o vídeo: ' +
      'vazio volta como erro; página menor que o vídeo, imagem parada ou resolução diferente de size voltam em warnings.',
    inputSchema: {
      type: 'object',
      properties: {
        title: { type: 'string' },
        video: { type: 'string', description: 'Vídeo na pasta da aba (opcional; padrão: o mais novo).' },
        size: {
          type: 'object',
          properties: { width: { type: 'integer' }, height: { type: 'integer' } },
          required: ['width', 'height'],
          description: 'Tamanho passado ao browser_start_video (opcional; confere a resolução).'
        },
        steps: { type: 'array', items: {}, description: 'Passos do fluxo, em ordem (opcional).' }
      },
      required: ['title']
    },
    run: (args, context) => finishRecording(args, context)
  }
];
