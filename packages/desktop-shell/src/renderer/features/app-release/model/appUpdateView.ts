import { type AppUpdateStatusDto } from '@bento/core-domain';

/** Versão nova baixada que pede reinício (deixa o ↺ do Claude laranja); null = em dia. */
export function versionToAnnounce(status: AppUpdateStatusDto | null): string | null {
  const pending = status?.pending ?? null;
  return pending && pending !== status?.running ? pending : null;
}

/** Dica do ↺ laranja com versão nova baixada (R75); a falha ao reiniciar vence a dica. */
export function restartTooltip(update: { readonly pending: string; readonly byHand: boolean; readonly restarting: boolean; readonly error: string | null }): string {
  if (update.error) {
    return `Não reiniciou: ${update.error}`;
  }
  if (update.byHand) {
    return `Bento v${update.pending} disponível. Clique para abrir a página de download.`;
  }
  if (update.restarting) {
    return `Reiniciando o Bento para a v${update.pending}…`;
  }
  return `Bento v${update.pending} pronto. Clique para reiniciar o Bento no mesmo lugar (terminais e Claude seguem rodando).`;
}
