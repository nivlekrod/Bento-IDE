import os from 'node:os';
import { argumentLimit } from '../platform/argumentLimit';
import { createClaudeHooks } from '../platform/claudeHooks';
import { createLoginTerminal } from '../platform/loginTerminal';
import { createProgramLookup } from '../platform/programLookup';

/** Programas instalados nesta máquina (Claude Code, terminais). */
export const systemPrograms = createProgramLookup(process.platform, process.env, os.homedir());
export const systemLoginTerminal = createLoginTerminal(process.platform, process.env, systemPrograms);
export const systemClaudeHooks = createClaudeHooks(process.platform, process.env);
export const systemArgumentLimit = argumentLimit(process.platform);
