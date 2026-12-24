import { Terminal } from '@xterm/headless';
import { describe, expect, it } from 'vitest';
import { SessionScreen } from './SessionScreen';

const SIZE = { cols: 40, rows: 8 };
const BUILD = 22631;

async function screenWith(text: string, size = SIZE): Promise<SessionScreen> {
  const screen = new SessionScreen(size, BUILD);
  await new Promise<void>((done) => screen.write(text, done));
  return screen;
}

/** Tudo o que a pessoa vê e o que muda o jeito de o terminal responder. */
async function lookOf(text: string, size = SIZE): Promise<unknown> {
  const terminal = new Terminal({ ...size, scrollback: 5000, allowProposedApi: true });
  await new Promise<void>((done) => terminal.write(text, done));
  const { active } = terminal.buffer;
  const cells = Array.from({ length: active.length }, (_, row) => {
    const line = active.getLine(row);
    return Array.from({ length: size.cols }, (_item, column) => {
      const cell = line?.getCell(column);
      return [cell?.getChars() || ' ', cell?.getFgColor(), cell?.getBgColor(), cell?.isBold(), cell?.isInverse(), cell?.isUnderline()].join('|');
    });
  });
  return { cells, kind: active.type, cursor: [active.cursorX, active.cursorY], modes: { ...terminal.modes, wraparoundMode: true } };
}

const CASES: Readonly<Record<string, string>> = {
  'texto, acento e caractere largo': 'olá ação\r\n日本語 ✓\r\n$ ',
  'cores de 16, 256 e 24 bits, negrito e invertido': '\x1b[1;31merro\x1b[0m \x1b[38;5;208mlaranja\x1b[0m \x1b[48;2;1;2;3;97mrgb\x1b[0m \x1b[7;4mok\x1b[0m\r\nfim',
  'linha maior que a tela': `${'x'.repeat(95)}\r\ny`,
  'linha exatamente do tamanho da tela': `${'z'.repeat(40)}\r\nw`,
  'histórico rolado': Array.from({ length: 60 }, (_, line) => `linha ${line}`).join('\r\n'),
  'cursor no meio do texto': 'abc\r\ndef\r\nghi\x1b[2;2H',
  'programa de tela cheia por cima do shell': 'shell $ vim\r\n\x1b[?1049h\x1b[2J\x1b[H\x1b[44m editor \x1b[0m\x1b[5;3H~',
  'modos: colar com marca, mouse e foco': '\x1b[?2004h\x1b[?1002h\x1b[?1006h\x1b[?1004h\x1b[?1hpronto'
};

describe('tela guardada de uma sessão', () => {
  for (const [name, text] of Object.entries(CASES)) {
    it(`quem se liga vê a mesma tela: ${name}`, async () => {
      const screen = await screenWith(text);
      expect(await lookOf(screen.restoreText())).toEqual(await lookOf(text));
      screen.dispose();
    });
  }

  it('cursor escondido continua escondido, também depois de voltar a aparecer e sumir', async () => {
    expect((await screenWith('a\x1b[?25l')).restoreText().endsWith('\x1b[?25l')).toBe(true);
    expect((await screenWith('a\x1b[?25l\x1b[?25h')).restoreText()).not.toContain('\x1b[?25l');
  });

  it('texto para a foto: linha quebrada vira uma só, cores fecham na própria linha e o título fica fora', async () => {
    const screen = await screenWith(`\x1b]0;meu título\x07${'a'.repeat(50)}\r\n\x1b[32mverde\x1b[0m fim\r\n`);
    const [first, second] = screen.text().split('\n');
    expect([first, second]).toEqual(['a'.repeat(50), '\x1b[32mverde\x1b[0m fim\x1b[0m']);
    expect(screen.title).toBe('meu título');
  });

  it('a posição do cursor só existe quando já há texto', async () => {
    expect((await screenWith('')).cursor()).toBeNull();
    expect((await screenWith('ab\r\nc')).cursor()).toEqual({ row: 1, column: 1 });
  });
});
