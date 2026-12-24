import path from 'node:path';
import { createFileWriters } from '../platform/fileWriters';
import { createFolderMeasure } from '../platform/folderMeasure';
import { createOutlivingLaunch } from '../platform/outlivingLaunch';
import { createProcessMemory } from '../platform/processMemory';
import { createSessionSystem } from './sessionSystem';

/** Para o que continua aberto quando o Bento fecha ou se atualiza. */
export const systemOutlivingLaunch = createOutlivingLaunch(process.platform, process.env);
/** Sessões de terminal desta máquina: o tmux do Bento no Linux, o serviço de sessões no Windows. */
export const systemSessions = createSessionSystem(process.platform, {
  env: process.env,
  serviceEntry: path.join(__dirname, 'sessionService.js'),
  outlive: systemOutlivingLaunch
});
export const systemFileWriters = createFileWriters(process.platform, process.env);
export const systemFolderMeasure = createFolderMeasure(process.platform, process.env);
export const systemProcessMemory = createProcessMemory(process.platform, process.env);
