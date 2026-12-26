import { commandSessionName, isCommandSessionOf, type TerminalSessionGateway } from '@bento/core-domain';

/**
 * Número do próximo terminal de comando de cada aba (`<aba>_cmd<n>`), um só para o espelho e para
 * "Rodar de novo": dois contadores dariam o mesmo nome, e o segundo cairia na sessão do primeiro.
 */
export class CommandNumbers {
  /** Promessa, e não número: dois comandos juntos na primeira vez esperam a mesma leitura. */
  private readonly counters = new Map<string, Promise<number>>();

  public constructor(private readonly terminals: Pick<TerminalSessionGateway, 'listSessions'>) {}

  /** Nome da próxima sessão; na primeira vez, continua do maior número que já existe no tmux. */
  public async nextSession(tabSessionName: string): Promise<string> {
    const next = (this.counters.get(tabSessionName) ?? this.lastListed(tabSessionName)).then((last) => last + 1);
    this.counters.set(tabSessionName, next);
    try {
      return commandSessionName(tabSessionName, await next);
    } catch (error: unknown) {
      this.counters.delete(tabSessionName);
      throw error;
    }
  }

  private async lastListed(tabSessionName: string): Promise<number> {
    const listed = (await this.terminals.listSessions()).filter((name) => isCommandSessionOf(tabSessionName, name));
    return Math.max(0, ...listed.map((name) => Number(/_cmd(\d+)$/.exec(name)?.[1] ?? 0)));
  }
}
