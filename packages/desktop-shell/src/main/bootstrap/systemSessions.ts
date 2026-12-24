import path from 'node:path';
import { createFileWriters } from '../platform/fileWriters';
import { createSessionSystem } from './sessionSystem';

/** Sessões de terminal desta máquina: o tmux do Bento no Linux, o serviço de sessões no Windows. */
export const systemSessions = createSessionSystem(process.platform, { env: process.env, serviceEntry: path.join(__dirname, 'sessionService.js') });
export const systemFileWriters = createFileWriters(process.platform, process.env);
