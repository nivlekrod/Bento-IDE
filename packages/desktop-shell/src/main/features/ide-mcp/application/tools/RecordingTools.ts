import { promises as fs } from 'node:fs';
import { z } from 'zod';
import { type FlowDiagram, type FlowStep } from '@bento/core-domain';
import { type McpTool, type ToolContext } from '../ToolTypes';
import { resolveInsideWorkspace } from '../WorkspacePathGuard';
import { readFlowImage } from './flowImages';
import { asJson, relativeOrNull } from './ToolHelpers';

const gifSchema = z
  .object({
    video: z.string().min(1).max(4096),
    output: z.string().min(1).max(4096).optional(),
    fps: z.number().int().min(1).max(15).optional(),
    width: z.number().int().min(160).max(1920).optional()
  })
  .strict();

export const stepSchema = z
  .object({
    id: z.string().min(1).max(64),
    label: z.string().min(1).max(80),
    description: z.string().max(240).optional(),
    image: z.string().min(1).max(4096).optional()
  })
  .strict();

const flowSchema = z
  .object({
    title: z.string().min(1).max(120),
    steps: z.array(stepSchema).min(1).max(24),
    links: z.array(z.object({ from: z.string().min(1).max(64), to: z.string().min(1).max(64), label: z.string().max(60).optional() }).strict()).max(60).optional()
  })
  .strict();

/** Vídeo (na pasta da aba) → GIF ao lado, ou em `output` (também na pasta da aba). */
async function convertVideoToGif(args: unknown, context: ToolContext): Promise<string> {
  return asJson(await gifFromVideo(gifSchema.parse(args), context));
}

/** Converte o vídeo (pasta da aba) e devolve o GIF relativo à aba. */
export async function gifFromVideo(input: z.infer<typeof gifSchema>, context: ToolContext) {
  const video = await resolveInsideWorkspace(context.workspaceDirectory, input.video);
  if (!(await fs.stat(video).catch(() => null))?.isFile()) {
    throw new Error('Vídeo não encontrado.');
  }
  const output = await resolveInsideWorkspace(context.workspaceDirectory, input.output ?? `${video.replace(/\.[^./\\]+$/, '')}.gif`);
  if (!output.toLowerCase().endsWith('.gif')) {
    throw new Error('O arquivo de saída precisa terminar em .gif.');
  }
  const result = await context.recordings.toGif(video, output, { fps: input.fps ?? 8, width: input.width ?? 960 });
  return { gif: relativeOrNull(context, output), frames: result.frames, bytes: result.bytes };
}

async function toStep(step: z.infer<typeof stepSchema>, context: ToolContext): Promise<FlowStep> {
  const base = { id: step.id, label: step.label, ...(step.description ? { description: step.description } : {}) };
  if (!step.image) {
    return base;
  }
  // O print fica na pasta da aba (ex.: .bento/gravacoes): nada de fora dela é lido (R40).
  const file = await resolveInsideWorkspace(context.workspaceDirectory, step.image);
  return { ...base, image: await readFlowImage(file) };
}

async function drawFlowOnBoard(args: unknown, context: ToolContext): Promise<string> {
  return asJson(await drawFlow(flowSchema.parse(args), context));
}

/** Acrescenta o fluxo ao Quadro do workspace da aba. */
export async function drawFlow(input: z.infer<typeof flowSchema>, context: ToolContext) {
  const steps = await Promise.all(input.steps.map((step) => toStep(step, context)));
  const links = (input.links ?? []).map((link) => ({ from: link.from, to: link.to, ...(link.label ? { label: link.label } : {}) }));
  const diagram: FlowDiagram = { title: input.title, steps, links };
  const result = await context.recordings.addFlow(context.tabId, diagram);
  return { board: 'Quadro do workspace da aba', elements: result.elements };
}

export const RECORDING_TOOLS: ReadonlyArray<McpTool> = [
  {
    name: 'convert_video_to_gif',
    description:
      'Converte um vídeo gravado pelo bento-browser (browser_start_video/browser_stop_video, .webm na pasta da aba, ' +
      'ex.: .bento/gravacoes/fluxo.webm) em GIF animado, salvo ao lado do vídeo ou em output. fps padrão 8, largura máxima padrão 960.',
    inputSchema: {
      type: 'object',
      properties: {
        video: { type: 'string', description: 'Caminho do vídeo, relativo à pasta da aba ou absoluto dentro dela.' },
        output: { type: 'string', description: 'Caminho do .gif (opcional).' },
        fps: { type: 'integer', minimum: 1, maximum: 15 },
        width: { type: 'integer', minimum: 160, maximum: 1920 }
      },
      required: ['video']
    },
    run: (args, context) => convertVideoToGif(args, context)
  },
  {
    name: 'draw_flow_on_board',
    description:
      'Desenha um fluxo de uso no Quadro (Excalidraw) do workspace da aba: título, uma caixa por passo (com o print da ' +
      'tela em cima, se image for o caminho de um PNG/JPEG, ex.: tirado com browser_take_screenshot) e setas entre os ' +
      'passos. Sem links, liga os passos na ordem. Só acrescenta abaixo do que já existe no quadro; nada é apagado.',
    inputSchema: {
      type: 'object',
      properties: {
        title: { type: 'string' },
        steps: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              id: { type: 'string' },
              label: { type: 'string' },
              description: { type: 'string' },
              image: { type: 'string', description: 'Caminho de um print PNG ou JPEG (opcional).' }
            },
            required: ['id', 'label']
          }
        },
        links: {
          type: 'array',
          items: { type: 'object', properties: { from: { type: 'string' }, to: { type: 'string' }, label: { type: 'string' } }, required: ['from', 'to'] }
        }
      },
      required: ['title', 'steps']
    },
    run: (args, context) => drawFlowOnBoard(args, context)
  }
];
