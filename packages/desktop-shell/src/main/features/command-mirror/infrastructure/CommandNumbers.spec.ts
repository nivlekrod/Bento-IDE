import { expect, it } from 'vitest';
import { CommandNumbers } from './CommandNumbers';

it('dois comandos juntos na aba recém-aberta ganham terminais diferentes, depois dos que já existem', async () => {
  const numbers = new CommandNumbers({ listSessions: async () => ['bento_proj_1_ab12', 'bento_proj_1_ab12_cmd3'] });
  const names = await Promise.all([1, 2].map(() => numbers.nextSession('bento_proj_1_ab12')));
  expect(names).toEqual(['bento_proj_1_ab12_cmd4', 'bento_proj_1_ab12_cmd5']);
});

it('lista de sessões que falhou uma vez é lida de novo no comando seguinte', async () => {
  let asked = 0;
  const listSessions = async (): Promise<string[]> => {
    asked += 1;
    if (asked === 1) {
      throw new Error('serviço fora');
    }
    return [];
  };
  const numbers = new CommandNumbers({ listSessions });
  await expect(Promise.all([1, 2].map(() => numbers.nextSession('bento_proj_1_ab12')))).rejects.toThrow('serviço fora');
  expect(await numbers.nextSession('bento_proj_1_ab12')).toBe('bento_proj_1_ab12_cmd1');
});
