import os from 'node:os';
import { findChromiumBinary } from '../features/browser-preview';
import { findPlaywrightFfmpeg } from '../features/recordings';
import { browserPlacesFor } from '../platform/browserPlaces';
import { createProcessTrees } from '../platform/processTrees';

const places = browserPlacesFor(process.platform, process.env, os.homedir());

export const findSystemChromium = (): Promise<string | null> => findChromiumBinary(places);
export const findSystemFfmpeg = (): Promise<string | null> => findPlaywrightFfmpeg(places);

/** Quem abre e encerra processos com os filhos deles, do jeito de cada sistema. */
export const systemProcessTrees = createProcessTrees(process.platform, process.env);
